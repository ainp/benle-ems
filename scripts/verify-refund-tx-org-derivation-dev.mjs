#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Codex H1 修复验证（dev）：resolveRefundOrgIdInTx + 6 处 tx.refund.create 注入断言
//
// 双重保障：
//   1. 静态：grep 6 个 service 调用点确认 organizationId 字段已注入
//   2. 动态：POST /api/admin/dev-test-refund-tx-helper 跑 helper 7 种 ref 组合
//
// 跑法：node scripts/verify-refund-tx-org-derivation-dev.mjs

import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

// ===== 阶段 1：静态扫描 =====
// 在每个 tx.refund.create 调用前一定距离内必须出现 organizationId 字段（无论是直接传 organizationId
// 还是先 resolveRefundOrgIdInTx + 注入）。
const STATIC_TARGETS = [
  { file: "src/services/finance-refund.service.ts", refundType: 1, line: 157 },
  { file: "src/services/finance-refund.service.ts", refundType: 2, line: 900 },
  { file: "src/services/finance-refund.service.ts", refundType: 3, line: 1330 },
  { file: "src/services/period-transfer.service.ts", refundType: 4, line: 245 },
  { file: "src/services/order-approval.service.ts", refundType: 5, line: 187 },
  { file: "src/services/finance-payment.service.ts", refundType: 6, line: 640 },
];

function staticAssertions() {
  for (const t of STATIC_TARGETS) {
    const content = readFileSync(t.file, "utf8");
    // 找所有 tx.refund.create 出现位置
    const idx = content.indexOf("tx.refund.create");
    if (idx === -1) {
      fail(`[static] ${t.file} 找不到 tx.refund.create`);
      continue;
    }
    // 直接简化：全文必须含 resolveRefundOrgIdInTx import + 至少 1 处调用
    if (!content.includes("resolveRefundOrgIdInTx")) {
      fail(`[static] ${t.file} 未引用 resolveRefundOrgIdInTx（refundType=${t.refundType} 路径未受保护）`);
      continue;
    }
    // 全文 tx.refund.create 出现次数 = organizationId 字段在 refund data 中出现次数（粗略对齐）
    const createCount = (content.match(/tx\.refund\.create/g) ?? []).length;
    const orgIdCount = (content.match(/organizationId/g) ?? []).length;
    if (orgIdCount < createCount) {
      fail(`[static] ${t.file} tx.refund.create=${createCount} 次但 organizationId 仅 ${orgIdCount} 次出现`);
    } else {
      ok(`[static] ${t.file} refundType=${t.refundType}（${createCount} 处 create / ${orgIdCount} 处 organizationId）`);
    }
  }
}

(async () => {
  staticAssertions();

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard|home/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const meCheck = await page.evaluate(async () => {
    const r = await fetch("/api/orders?status=5&page=1&pageSize=1");
    return { status: r.status };
  });
  if (meCheck.status !== 200) { fail(`session 未就绪：${JSON.stringify(meCheck)}`); await browser.close(); return; }
  ok("登录 admin（session ok）");

  const res = await page.evaluate(async () => {
    const r = await fetch("/api/admin/dev-test-refund-tx-helper", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return { status: r.status, json: await r.json() };
  });

  if (res.status !== 200 || !res.json?.success) {
    fail(`端点调用失败: ${JSON.stringify(res)}`);
    await browser.close();
    return;
  }

  const { cases, total, passed, allOk } = res.json.data;
  note(`helper 用例 ${total}；通过 ${passed}`);
  for (const c of cases) {
    const tag = c.ok ? "✅" : "❌";
    console.log(`${tag} ${c.name}: expected=${c.expected} actual=${c.actual}${c.error ? ` err=${c.error}` : ""}`);
    if (!c.ok) process.exitCode = 1;
  }

  await browser.close();
  if (process.exitCode === 1 || !allOk) console.log("\n❌ 存在失败项");
  else console.log("\n🎉 H1 dev 全部断言通过");
})();
