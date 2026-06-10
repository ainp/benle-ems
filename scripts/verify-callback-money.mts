/**
 * dev faithful 验证：支付回调 P3-1 金额校验 + P3-2 并发乐观锁守卫
 *
 * 手法：本地 tsx 直接 import 真实 handleWechatNotify / handleAlipayNotify（不重写逻辑），
 *       连 dev DB，用 runWithRlsBypass 镜像回调路由的执行上下文，建「裸 Payment / 最小 Order」
 *       fixture → 调真实 handler → 断言 DB 真实状态 → 硬删清理（可重复跑、不留垃圾、不碰 prod）。
 *
 * 覆盖（对应 src/services/finance-payment.service.ts handleWechatNotify/handleAlipayNotify）：
 *   P3-1a 微信金额不符 → status 仍 0 + payment.amount_mismatch OutboxEvent
 *   P3-1b 支付宝金额不符 → 同上
 *   P3-1c 金额匹配（对照） → status→10（证明拒绝是"因金额"而非"一律挡"）
 *   P3-1d 金额字段缺失 → status→10（不误拒正常支付，保留幂等推进）
 *   P3-2  并发两回调同单 → 只有一次推进（唯一 wechat_paid 状态日志，订单不双推、课时不翻倍）
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-callback-money.mts
 */
import { readFileSync } from "node:fs";

// 1) 注入 dev env —— 必须在 import 任何业务模块之前（@/lib/env 在 import 时强校验）
for (const line of readFileSync(".env.development.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.CHROMIUM_TOKEN ||= "verify-dummy-token-0123456789"; // 仅为通过 env 强校验，回调逻辑不读它

const fails: string[] = [];
const ok = (m: string) => console.log(`  ✅ ${m}`);
const bad = (m: string) => { console.log(`  ❌ ${m}`); fails.push(m); };
const assert = (c: boolean, m: string) => (c ? ok(m) : bad(m));

const TAG = `__T_CBMONEY_${Date.now()}`;
const nextNo = (s: string) => `${TAG}_${s}_${Math.random().toString(36).slice(2, 8)}`;

/** 构造微信回调对象（amountTotal=undefined 模拟金额字段缺失） */
function wechatNotify(outTradeNo: string, txId: string, amountTotal?: number) {
  const base: Record<string, unknown> = {
    mchid: "1", appid: "wx", out_trade_no: outTradeNo, transaction_id: txId,
    trade_type: "NATIVE", trade_state: "SUCCESS", trade_state_desc: "OK",
    bank_type: "OTHERS", success_time: new Date().toISOString(), payer: { openid: "o" },
  };
  if (typeof amountTotal === "number") base.amount = { total: amountTotal, payer_total: amountTotal, currency: "CNY" };
  return base; // 以 any 传入，刻意省略 amount 模拟缺失
}

/** 构造支付宝回调对象 */
function alipayNotify(outTradeNo: string, tradeNo: string, totalAmountYuan: string) {
  return {
    notify_type: "trade_status_sync", notify_id: "n", notify_time: new Date().toISOString(),
    trade_no: tradeNo, out_trade_no: outTradeNo, trade_status: "TRADE_SUCCESS",
    total_amount: totalAmountYuan, gmt_payment: "2026-06-09 12:00:00",
  };
}

async function main() {
  const { handleWechatNotify, handleAlipayNotify } = await import("@/services/finance-payment.service");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  const { prisma } = await import("@/lib/prisma");

  // 镜像回调路由：handler 内部自开 runScopedTx，外层只需 runWithRlsBypass（可信系统入口，跨 org）。
  const bypass = <T>(fn: () => Promise<T>) => runWithRlsBypass(fn);
  // fixture/断言/清理的裸 DB 操作：单例 prisma 以 ems_app 身份受 RLS deny-by-default 拦截，
  // 必须经 runScopedTx（其内 activateRlsBypassInTx 设事务级 GUC 才解锁），用注入的 tx 客户端。
  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const tx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));

  /** 建裸 Payment（无 order/deposit → handler 推进后不进任何副作用分支） */
  const mkBarePayment = (price: number, payMethod: "wechat" | "alipay") =>
    tx((t) => t.payment.create({
      data: { no: nextNo("P"), price, status: 0, payMethod, bizType: "order" },
      select: { id: true, no: true },
    }));

  try {
    console.log(`\n=== P3-1a 微信金额不符 → 拒绝推进 + 异常通知 ===`);
    {
      const p = await mkBarePayment(10, "wechat");
      await bypass(() => handleWechatNotify(wechatNotify(p.no, "wx_tid_mismatch", 99) as never));
      const after = await tx((t) => t.payment.findUniqueOrThrow({ where: { id: p.id } }));
      assert(after.status === 0, `微信金额不符：Payment.status 仍为 0（实得 ${after.status}）`);
      const ev = await tx((t) => t.outboxEvent.findFirst({
        where: { topic: "payment.amount_mismatch", payload: { path: ["paymentId"], equals: p.id } },
      }));
      assert(!!ev, "微信：生成 payment.amount_mismatch OutboxEvent");
      const pl = (ev?.payload ?? {}) as Record<string, unknown>;
      assert(pl.expectedCents === 10 && pl.notifyCents === 99 && pl.payMethod === "wechat",
        `异常事件金额字段正确（expected=${pl.expectedCents} notify=${pl.notifyCents} ${pl.payMethod}）`);
    }

    console.log(`\n=== P3-1b 支付宝金额不符 → 拒绝推进 + 异常通知 ===`);
    {
      const p = await mkBarePayment(10, "alipay");
      await bypass(() => handleAlipayNotify(alipayNotify(p.no, "ali_trade_mismatch", "0.99") as never));
      const after = await tx((t) => t.payment.findUniqueOrThrow({ where: { id: p.id } }));
      assert(after.status === 0, `支付宝金额不符：Payment.status 仍为 0（实得 ${after.status}）`);
      const ev = await tx((t) => t.outboxEvent.findFirst({
        where: { topic: "payment.amount_mismatch", payload: { path: ["paymentId"], equals: p.id } },
      }));
      assert(!!ev, "支付宝：生成 payment.amount_mismatch OutboxEvent");
      const pl = (ev?.payload ?? {}) as Record<string, unknown>;
      assert(pl.expectedCents === 10 && pl.notifyCents === 99 && pl.payMethod === "alipay",
        `异常事件金额字段正确（expected=${pl.expectedCents} notify=${pl.notifyCents} ${pl.payMethod}）`);
    }

    console.log(`\n=== P3-1c 金额匹配（对照）→ 正常推进 status→10 ===`);
    {
      const p = await mkBarePayment(10, "wechat");
      await bypass(() => handleWechatNotify(wechatNotify(p.no, "wx_tid_match", 10) as never));
      const after = await tx((t) => t.payment.findUniqueOrThrow({ where: { id: p.id } }));
      assert(after.status === 10, `金额匹配：Payment.status→10（实得 ${after.status}，证明拒绝是"因金额"而非"一律挡"）`);
    }

    console.log(`\n=== P3-1d 金额字段缺失 → 不误拒，保留幂等推进 status→10 ===`);
    {
      const p = await mkBarePayment(10, "wechat");
      await bypass(() => handleWechatNotify(wechatNotify(p.no, "wx_tid_noamount", undefined) as never));
      const after = await tx((t) => t.payment.findUniqueOrThrow({ where: { id: p.id } }));
      assert(after.status === 10, `金额缺失：Payment.status→10（不误拒正常支付，实得 ${after.status}）`);
    }

    console.log(`\n=== P3-2 并发两回调同单 → 乐观锁守卫只放行一次 ===`);
    {
      const fx = await tx(async (t) => ({
        student: await t.student.findFirst({ select: { id: true } }),
        campus: await t.campus.findFirst({ select: { id: true } }),
      }));
      if (!fx.student || !fx.campus) {
        bad("P3-2：dev 缺少 student/campus fixture，无法构造最小 Order（跳过）");
      } else {
        const order = await tx((t) => t.order.create({
          data: { no: nextNo("O"), status: 0, studentId: fx.student!.id, campusId: fx.campus!.id },
          select: { id: true },
        }));
        const p = await tx((t) => t.payment.create({
          data: { no: nextNo("P2"), price: 10, status: 0, payMethod: "wechat", bizType: "order", orderId: order.id },
          select: { id: true, no: true },
        }));
        // 同一 bypass 上下文内 Promise.all 并发跑两次（各自 runScopedTx → 独立连接 → 真并发）
        await bypass(() => Promise.all([
          handleWechatNotify(wechatNotify(p.no, "wx_concurrent_A", 10) as never),
          handleWechatNotify(wechatNotify(p.no, "wx_concurrent_B", 10) as never),
        ]));
        const logs = await tx((t) => t.orderStatusLog.findMany({
          where: { orderId: order.id, reasonCode: "wechat_paid" },
        }));
        assert(logs.length === 1, `并发守卫：只有 1 条 wechat_paid 状态日志（实得 ${logs.length}；守卫失效会是 2）`);
        const ord = await tx((t) => t.order.findUniqueOrThrow({ where: { id: order.id } }));
        assert(ord.status === 5, `订单最终 status=5（只推进一次，实得 ${ord.status}）`);
        const pay = await tx((t) => t.payment.findUniqueOrThrow({ where: { id: p.id } }));
        assert(pay.status === 10, `支付单最终 status=10（实得 ${pay.status}）`);
        const ch = await tx((t) => t.classHour.count({ where: { orderId: order.id } }));
        assert(ch === 0, `空 Order 不生成课时，副作用受控（实得 ${ch}）`);
      }
    }
  } finally {
    // 硬删清理（按 FK 安全顺序，全部按 TAG 前缀）
    await tx(async (t) => {
      const pays = await t.payment.findMany({ where: { no: { startsWith: TAG } }, select: { id: true, orderId: true } });
      const orderIds = pays.map((x) => x.orderId).filter((x): x is string => !!x);
      for (const pid of pays.map((x) => x.id)) {
        await t.outboxEvent.deleteMany({ where: { payload: { path: ["paymentId"], equals: pid } } });
      }
      if (orderIds.length) {
        await t.classHour.deleteMany({ where: { orderId: { in: orderIds } } });
        await t.orderStatusLog.deleteMany({ where: { orderId: { in: orderIds } } });
      }
      await t.payment.deleteMany({ where: { no: { startsWith: TAG } } });
      await t.order.deleteMany({ where: { no: { startsWith: TAG } } });
    });
    await prisma.$disconnect();
  }

  console.log(`\n${"=".repeat(48)}`);
  if (fails.length) {
    console.log(`❌ 失败 ${fails.length} 项：`);
    fails.forEach((f) => console.log(`   - ${f}`));
    process.exit(1);
  }
  console.log(`🎉 全部通过（P3-1 金额校验 + P3-2 并发守卫，真实 handler 端到端）`);
}

main().catch((e) => { console.error("脚本异常:", e?.stack || e?.message || e); process.exit(1); });
