#!/usr/bin/env node
/**
 * Prod smoke：续费门槛 banner 仅在续费政策 Tab 显示（只读）
 * 用法：node scripts/verify-threshold-moved-prod.mjs
 */

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"]', "admin");
  await page.fill('input[type="password"]', "abc123abc");
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 15_000 });

  await page.goto(`${BASE}/settings`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: "优惠政策" }).click();
  await page.waitForTimeout(1500);

  // ===== 招新 Tab（默认）：不显示门槛 =====
  const newTabThreshold = await page.getByText("续费资格门槛").count();
  if (newTabThreshold === 0) ok("UI: 招新政策 Tab（默认）不显示「续费资格门槛」banner");
  else fail(`UI: 招新政策 Tab 仍残留「续费资格门槛」banner (count=${newTabThreshold})`);
  await page.screenshot({ path: "/tmp/prod-discount-new-tab.png", fullPage: false });

  // ===== 续费 Tab：显示门槛（TabsTrigger 是 role=tab） =====
  await page.getByRole("tab", { name: "续费政策" }).click();
  await page.waitForTimeout(800);
  const renewTabThreshold = await page.getByText("续费资格门槛").count();
  if (renewTabThreshold > 0) ok("UI: 续费政策 Tab 显示「续费资格门槛」banner");
  else fail("UI: 续费政策 Tab 缺「续费资格门槛」banner");
  const rolling = await page.getByText(/rolling 历史课时/).count();
  const seasonal = await page.getByText(/multi-seasonal 历史课时/).count();
  if (rolling > 0 && seasonal > 0) ok("UI: 续费 Tab 含 rolling + seasonal 两个门槛输入");
  else fail(`UI: 续费 Tab 门槛输入缺失 rolling=${rolling} seasonal=${seasonal}`);
  await page.screenshot({ path: "/tmp/prod-discount-renew-tab.png", fullPage: false });

  await browser.close();
  if (process.exitCode === 1) console.log("\n❌ 验证未全绿");
  else console.log("\n🎉 续费门槛位置调整 prod smoke 通过");
})();
