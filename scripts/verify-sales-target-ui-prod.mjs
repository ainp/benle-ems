#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（prod，只读）：销售月目标 UI 入口
//
// 验证项（无任何修改操作，避免影响业务）：
//   1) admin 访问 /settings → 优惠政策 tab → 渲染「销售月目标（默认）」输入框
//   2) GET API 返回有效金额
//   3) /home/sales summary progress.target 与 GET API cents 一致

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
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
    await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 20000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

    // ====== 1) settings 优惠政策 tab 渲染 ======
    await page.goto(`${BASE}/settings`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    await page.click('button[role="tab"]:has-text("优惠政策")');
    await page.waitForTimeout(800);
    const targetLabel = await page.locator('text="销售月目标（默认）："').count();
    if (targetLabel > 0) ok(`prod /settings → 优惠政策 tab 渲染「销售月目标（默认）」`);
    else fail(`prod 未找到「销售月目标（默认）」标签`);

    const saveBtnVisible = await page.locator('div:has(> div > span:text("销售月目标（默认）：")) button:has-text("保存")').count();
    if (saveBtnVisible === 0) ok(`保存按钮默认隐藏（无编辑时）`);
    else fail(`保存按钮异常显示`);

    // ====== 2) GET API ======
    const getResp = await page.evaluate(async () => {
      const r = await fetch(`/api/admin/system-configs/sales-month-target`);
      return await r.json();
    });
    if (getResp?.success && typeof getResp.data?.cents === "number" && getResp.data.cents >= 0) {
      ok(`GET 月目标 API 200，cents=${getResp.data.cents} (¥${getResp.data.yuan})`);
    } else {
      fail(`GET API 异常：${JSON.stringify(getResp).slice(0, 200)}`);
    }

    // ====== 3) sales summary target 一致 ======
    const salesResp = await page.evaluate(async () => {
      const r = await fetch(`/api/home/summary?role=sales`);
      return await r.json();
    });
    const target = salesResp?.data?.data?.progress?.target;
    if (target === getResp.data.cents) {
      ok(`/home/sales progress.target=${target} 与 SystemConfig 一致`);
    } else {
      fail(`target=${target} ≠ SystemConfig cents=${getResp.data.cents}`);
    }

    await ctx.close();
    console.log("\n===== 总结 =====");
    if (process.exitCode) console.log("❌ 部分验证失败"); else console.log("✅ 所有 prod UI 验证通过");
  } finally {
    await browser.close();
  }
})();
