#!/usr/bin/env node
/**
 * Prod smoke：续费 SKU FK 化 v3.1（只读）
 * 用法：node scripts/verify-renewal-policy-fk-prod.mjs
 */

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));

  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"]', "admin");
  await page.fill('input[type="password"]', "abc123abc");
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 15_000 });
  ok("Prod login OK");

  await page.goto(`${BASE}/settings`);
  await page.waitForLoadState("networkidle");

  // ===== 优惠政策 tab：续费政策仍可见 + 3 条 type=3 =====
  await page.getByRole("tab", { name: "优惠政策" }).click();
  await page.waitForTimeout(1500);
  await page.getByRole("tab", { name: "续费政策" }).click();
  await page.waitForTimeout(800);
  const renewItems = await page.locator("tbody tr").allTextContents();
  const renewCount = renewItems.filter((t) => /续费优惠[012]/.test(t)).length;
  if (renewCount >= 3) ok(`UI: 续费政策 Tab 可见 ${renewCount} 条续费档位`);
  else fail(`UI: 续费政策只见 ${renewCount} 条（期望 3）`);

  // ===== 续费政策表单仍能打开（验回归不挂） =====
  await page.getByRole("button", { name: /新增续费政策/ }).click();
  await page.waitForTimeout(800);
  const hasNewForm = await page.getByText("续费优惠（固定减免）").count();
  if (hasNewForm > 0) ok("UI: 新增续费政策表单正常打开（type=3 单值减免）");
  else fail("UI: 新增续费政策表单异常");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // ===== 主截图：续费政策列表 =====
  await page.screenshot({ path: "/tmp/prod-renew-policies.png", fullPage: false });

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全绿");
  else console.log("\n🎉 prod smoke 通过");
})();
