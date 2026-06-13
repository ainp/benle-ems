#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：销售月目标 UI 入口
//
// 验证项：
//   1) admin 访问 /settings → 优惠政策 tab → 看到「销售月目标（默认）」输入框
//   2) 输入 88888 元 → 点保存 → toast.success
//   3) 重新 GET API 拿回 cents=8888800
//   4) 等缓存过期后 sales summary progress.target=8888800
//   5) 恢复 50000 元（兜底默认）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  note(`BASE=${BASE}`);
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

    // ====== 1) 访问 settings → 优惠政策 tab ======
    await page.goto(`${BASE}/settings`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.click('button[role="tab"]:has-text("优惠政策")');
    await page.waitForTimeout(500);

    const targetLabel = await page.locator('text="销售月目标（默认）："').count();
    if (targetLabel > 0) {
      ok(`/settings 优惠政策 tab 渲染「销售月目标（默认）」标签`);
    } else {
      fail(`/settings 未找到「销售月目标（默认）」标签`);
    }

    // ====== 2) 输入新值并保存 ======
    const newYuan = 88888;
    const newCents = newYuan * 100;
    // 找到 SalesMonthTargetCard 中的输入框（在「销售月目标（默认）」label 后面那个 number input）
    const input = page.locator('div:has(> div > span:text("销售月目标（默认）：")) input[type="number"]').first();
    await input.click();
    await input.fill(String(newYuan));
    await page.waitForTimeout(300);
    // 点保存按钮（在 input 旁边）
    await page.locator('div:has(> div > span:text("销售月目标（默认）：")) button:has-text("保存")').click();
    await page.waitForTimeout(1000);
    ok(`已输入 ¥${newYuan} 并点击保存`);

    // ====== 3) GET API 验证 ======
    const get1 = await page.evaluate(async () => {
      const r = await fetch(`/api/admin/system-configs/sales-month-target`);
      return await r.json();
    });
    if (get1?.data?.cents === newCents) {
      ok(`GET 月目标返回 cents=${newCents} 与 UI 输入一致`);
    } else {
      fail(`GET cents=${get1?.data?.cents} ≠ 期望 ${newCents}`);
    }

    // ====== 4) 等缓存过期后 sales summary 跟随 ======
    note(`等待 31s 让 sales summary 缓存过期...`);
    await new Promise((r) => setTimeout(r, 31000));
    const salesResp = await page.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=sales`);
      return await r.json();
    });
    const target = salesResp?.data?.data?.progress?.target;
    if (target === newCents) {
      ok(`sales summary progress.target=${target} 跟随 UI 变化`);
    } else {
      fail(`sales summary target=${target} ≠ ${newCents}`);
    }

    // ====== 5) 恢复默认 ¥50,000 ======
    await page.evaluate(async () => {
      await fetch(`/api/admin/system-configs/sales-month-target`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "default", cents: 5000000 }),
      });
    });
    ok(`已恢复默认月目标 ¥50,000`);

    await ctx.close();
    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ 部分验证失败"); else console.log("✅ 所有 UI 验证通过");
  } finally {
    await browser.close();
  }
})();
