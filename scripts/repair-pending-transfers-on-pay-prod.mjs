#!/usr/bin/env node
/**
 * v3.7.1 prod 存量修复：扫所有 PeriodTransfer.status=pending 且 upgradeOrder.status≥5
 * 的孤儿记录，按 orderId 分组主动激活
 *
 * 触发场景：v3.7.1 部署前的补差订单已支付（status=5/10）但 PeriodTransfer 仍 pending —
 * 这些客户的转期被卡住等 T+1 对账才能生效，本脚本主动激活让转期立即到位。
 *
 * 安全约束：
 *  - DRY_RUN 模式（默认）：只列出会激活的 transfer + 关联 order，不动数据
 *  - APPLY 模式（显式 --apply）：实际调 activatePendingTransfers
 *  - 每条记录详细打印（orderId / orderNo / transferKind / splitMode / consumedHoursAtSplit）
 *
 * 用法：
 *   node scripts/repair-pending-transfers-on-pay-prod.mjs            # DRY_RUN 预览
 *   node scripts/repair-pending-transfers-on-pay-prod.mjs --apply    # 实际激活
 */

import { execSync } from "node:child_process";

const SSH_TARGET = "deploy@ems.ben-le.cn";
const APPLY = process.argv.includes("--apply");

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

function runProdPrisma(jsCode) {
  const b64 = Buffer.from(jsCode, "utf8").toString("base64");
  return execSync(
    `ssh ${SSH_TARGET} 'docker exec app-claude node -e "eval(Buffer.from(\\"${b64}\\",\\"base64\\").toString(\\"utf8\\"))"'`,
    { encoding: "utf8" },
  );
}

(async () => {
  console.log(`=== ${APPLY ? "APPLY" : "DRY_RUN"} 模式 — 修复 prod pending PeriodTransfer ===\n`);

  // 第一步：列出所有候选
  const scan = runProdPrisma(`
    const { PrismaClient } = require('@prisma/client');
    const p = new PrismaClient();
    (async () => {
      try {
        const transfers = await p.periodTransfer.findMany({
          where: { status: 'pending', upgradeOrderId: { not: null } },
          include: {
            upgradeOrder: { select: { id: true, no: true, status: true, payTime: true, payPrice: true } },
            fromPeriod: {
              select: {
                id: true, seqNo: true, season: true, seasonYear: true,
                consumedHours: true, periodHours: true,
                orderItem: { select: { order: { select: { id: true, no: true } } } },
              },
            },
          },
        });
        // 过滤 upgradeOrder.status ≥ 5（已支付，等待激活）
        const eligible = transfers.filter(t => t.upgradeOrder && t.upgradeOrder.status >= 5);
        console.log(JSON.stringify(eligible.map(t => ({
          id: t.id,
          splitMode: t.splitMode,
          transferKind: t.transferKind,
          consumedHoursAtSplit: t.consumedHoursAtSplit,
          priceDeltaCents: t.priceDeltaCents,
          upgradeOrder: { id: t.upgradeOrderId, no: t.upgradeOrder.no, status: t.upgradeOrder.status, payPrice: t.upgradeOrder.payPrice },
          fromPeriod: {
            id: t.fromPeriod.id, seqNo: t.fromPeriod.seqNo,
            season: t.fromPeriod.season, seasonYear: t.fromPeriod.seasonYear,
            consumedHours: t.fromPeriod.consumedHours, periodHours: t.fromPeriod.periodHours,
          },
          mainOrder: { id: t.fromPeriod.orderItem.order.id, no: t.fromPeriod.orderItem.order.no },
        }))));
      } catch (e) { console.log('SCAN_ERROR ' + e.message); }
      finally { await p.$disconnect(); }
    })();
  `);

  const scanLine = scan.trim().split("\n").pop();
  if (scanLine?.startsWith("SCAN_ERROR")) {
    fail(`scan 失败：${scanLine}`); return;
  }
  const eligible = JSON.parse(scanLine);
  if (eligible.length === 0) {
    ok("无 pending PeriodTransfer 需要激活，所有补差订单转期已正常生效");
    return;
  }
  note(`扫到 ${eligible.length} 条 pending transfer 待激活：`);
  for (const t of eligible) {
    console.log(`  • PeriodTransfer ${t.id}`);
    console.log(`    splitMode=${t.splitMode} kind=${t.transferKind} consumedHoursAtSplit=${t.consumedHoursAtSplit ?? "N/A"} priceDelta=¥${(t.priceDeltaCents ?? 0) / 100}`);
    console.log(`    主订单 ${t.mainOrder.no} 期 #${t.fromPeriod.seqNo} ${t.fromPeriod.season}${t.fromPeriod.seasonYear} (${t.fromPeriod.consumedHours}/${t.fromPeriod.periodHours} 节)`);
    console.log(`    补差订单 ${t.upgradeOrder.no} status=${t.upgradeOrder.status} ¥${(t.upgradeOrder.payPrice ?? 0) / 100}`);
  }

  if (!APPLY) {
    note(`\nDRY_RUN 模式：未实际修改数据。\n再次运行加 --apply 执行激活：`);
    note(`  node scripts/repair-pending-transfers-on-pay-prod.mjs --apply`);
    return;
  }

  // APPLY 模式：按 upgradeOrderId 分组激活
  console.log(`\n=== APPLY 模式：开始激活 ===`);
  const upgradeOrderIds = [...new Set(eligible.map((t) => t.upgradeOrder.id))];

  const activateResult = runProdPrisma(`
    const { PrismaClient } = require('@prisma/client');
    const upgradeOrderIds = ${JSON.stringify(upgradeOrderIds)};
    const p = new PrismaClient();
    (async () => {
      const results = [];
      try {
        for (const orderId of upgradeOrderIds) {
          try {
            const r = await p.\\$transaction(async (tx) => {
              const pending = await tx.periodTransfer.findMany({
                where: { upgradeOrderId: orderId, status: 'pending' },
                select: { id: true },
              });
              if (pending.length === 0) return { activated: 0, newAgreementIds: [], skip: true };

              // 内嵌调用 service：动态 require 编译后的 service
              const svc = require('./.next/standalone/dist/services/period-transfer.service');
              if (!svc.activatePendingTransfers) throw new Error('activatePendingTransfers 不存在');
              return svc.activatePendingTransfers(tx, pending.map(t => t.id), orderId);
            });
            results.push({ orderId, ok: true, ...r });
          } catch (e) {
            results.push({ orderId, ok: false, error: e.message });
          }
        }
        console.log(JSON.stringify(results));
      } finally { await p.$disconnect(); }
    })();
  `);

  const lastLine = activateResult.trim().split("\n").pop();
  let parsed;
  try { parsed = JSON.parse(lastLine); }
  catch { fail(`APPLY 失败：${lastLine.slice(0, 400)}`); return; }

  let okCount = 0, failCount = 0;
  for (const r of parsed) {
    if (r.ok) {
      okCount++;
      ok(`激活 ${r.orderId}：activated=${r.activated} pdfIds=${(r.newAgreementIds ?? []).length} 份新合同`);
    } else {
      failCount++;
      fail(`激活 ${r.orderId} 失败：${r.error}`);
    }
  }

  console.log(`\n========= 修复摘要 =========`);
  console.log(`总候选：${eligible.length} 条 pending transfer`);
  console.log(`激活订单：${okCount} 成功 / ${failCount} 失败`);
  if (failCount === 0) ok("全部修复完成！");
})();
