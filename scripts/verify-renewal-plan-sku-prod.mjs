#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
/**
 * Prod smoke：招新/续费优惠 SKU 化 v3 UI 验证（只读）
 *
 * 策略：只测优惠政策表单（最核心入口），SKU 表单依赖课程展开操作改用代码层面 grep 验证
 *
 * 用法：node scripts/verify-renewal-plan-sku-prod.mjs
 */

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 15_000 });
  ok("Prod login OK");

  await page.goto(`${BASE}/settings`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: "优惠政策" }).click();
  await page.waitForTimeout(1500);

  // 抓所有政策行的按钮，找到「新增...政策」
  const buttons = await page.locator("button").allTextContents();
  const policyAddBtn = buttons.find((b) => /新增.*政策/.test(b));
  if (!policyAddBtn) {
    fail("UI: 优惠政策 tab 未找到新增政策按钮");
    await page.screenshot({ path: "/tmp/prod-discount-tab.png" });
    await browser.close();
    return;
  }
  ok(`UI: 找到新增按钮文案「${policyAddBtn}」`);

  await page.getByRole("button", { name: policyAddBtn }).first().click();
  await page.waitForTimeout(1500);

  // 断言 1：默认显示「仅招新优惠 SKU」
  const scopeNew = await page.getByText(/仅招新优惠 SKU.*isAnnualPlan/).count();
  if (scopeNew > 0) ok("UI: 政策表单适用范围默认含「仅招新优惠 SKU（按 SKU isAnnualPlan 判定）」");
  else fail("UI: 政策表单未显示「仅招新优惠 SKU」");

  // 断言 2：旧文案不存在
  const oldText = await page.getByText("仅年报（按 SKU isAnnualPlan 判定）").count();
  if (oldText === 0) ok("UI: 适用范围不再含旧文案「仅年报（按 SKU isAnnualPlan 判定）」");
  else fail("UI: 仍含旧文案「仅年报」");

  // 断言 3：点开下拉看续费选项
  const scopeTrigger = page.getByText(/仅招新优惠 SKU/).first();
  await scopeTrigger.click();
  await page.waitForTimeout(600);
  const renewOpt = await page.getByRole("option", { name: /仅续费优惠 SKU.*isRenewalPlan/ }).count();
  if (renewOpt > 0) ok("UI: 适用范围下拉含「仅续费优惠 SKU（按 SKU isRenewalPlan 判定）」");
  else fail("UI: 适用范围下拉缺「仅续费优惠 SKU」");

  await page.screenshot({ path: "/tmp/prod-policy-form.png", fullPage: false });
  console.log("ℹ️  截图：/tmp/prod-policy-form.png");

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全绿");
  else console.log("\n🎉 Prod smoke 通过");
})();
