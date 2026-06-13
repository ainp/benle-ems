#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证：财务管理页第三方支付状态显示「已支付待对账」
// 1) admin 登录 prod
// 2) 调 /api/admin/backfill-payment-status-5 回填存量 Payment（offline + status=0 + reviewStatus=1 → 5）
// 3) 访问 /finance（支付管理 tab），筛选第三方支付方式
// 4) 找到目标订单 O20260512087252 关联的 Payment 行，验证支付状态 Badge 显示「已支付待对账」
//
// 用法: node scripts/verify-payment-status-5-prod.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const TARGET_CAMPUS = "cmokq5qab00jqqo015raay33f"; // 斗门珠峰
const TARGET_ORDER_NO = "O20260512087252";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // ===== 登录 =====
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 ${ADMIN_USER}`);

  await page.evaluate((campusId) => {
    try { localStorage.setItem("ems-campus", JSON.stringify({ state: { campusId, campusName: "斗门珠峰校区", campusList: [] }, version: 0 })); } catch {}
  }, TARGET_CAMPUS);

  // ===== Step 1: 回填 =====
  const backfill = await page.evaluate(async () => {
    const r = await fetch(`/api/admin/backfill-payment-status-5`, { method: "POST" });
    return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
  });
  if (backfill?.success) {
    ok(`存量回填成功：扫描 ${backfill.data.scanned}，更新 ${backfill.data.updated} 条`);
    backfill.data.payments.forEach((p) =>
      console.log(`   - ${p.no} ${p.bizType}/${p.subChannel ?? "-"} order=${p.orderId ?? p.depositId ?? "-"}`)
    );
  } else {
    fail(`存量回填失败：${JSON.stringify(backfill).slice(0, 300)}`);
  }

  // ===== Step 2: 财务管理页验证 =====
  await page.goto(`${BASE}/finance?tab=payments`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // 等待支付表格出现
  await page.waitForSelector("table", { timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: "/tmp/finance-payments-status-5.png", fullPage: false });

  // 找目标订单关联的支付行
  const targetRow = page.locator(`tr:has-text("${TARGET_ORDER_NO}")`);
  const rowCount = await targetRow.count();
  if (rowCount === 0) {
    fail(`财务管理页未找到订单 ${TARGET_ORDER_NO} 的 Payment 行`);
    await browser.close();
    return;
  }
  ok(`找到 ${rowCount} 条 ${TARGET_ORDER_NO} 关联的支付行`);

  const rowText = await targetRow.first().textContent();
  console.log(`   行文本: ${rowText?.replace(/\s+/g, " ").slice(0, 200)}`);

  if (rowText?.includes("已支付待对账")) {
    ok(`${TARGET_ORDER_NO} 支付状态显示「已支付待对账」`);
  } else if (rowText?.includes("待支付")) {
    fail(`${TARGET_ORDER_NO} 仍显示「待支付」（修复未生效）`);
  } else if (rowText?.includes("未知")) {
    fail(`${TARGET_ORDER_NO} 显示「未知」（PAY_STATUS 字典缺失）`);
  } else {
    fail(`${TARGET_ORDER_NO} 支付状态文案异常`);
  }

  // 同步看渠道（应当是「第三方/应急码」）
  if (rowText?.includes("第三方")) ok("渠道列显示「第三方」");
  else fail("渠道列未显示「第三方」");

  // 对账列应当显示「待审核」
  if (rowText?.includes("待审核")) ok("对账列显示「待审核」");
  else fail("对账列未显示「待审核」");

  await browser.close();
})().catch((e) => {
  console.error("脚本异常:", e);
  process.exit(1);
});
