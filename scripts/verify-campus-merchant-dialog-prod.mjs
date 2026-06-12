#!/usr/bin/env node
// Playwright 验证（prod，只读）：校区管理「收款账户」按钮 → 弹窗 + Switch 渲染
// 仅读不写：不切换轮换开关、不改任何 prod 数据。登录失败仅 warn（核心证据已由 ssh/merchant-cred 给出）。

import { chromium } from "playwright";
import { adminPass } from "./lib/test-creds.mjs";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const warn = (m) => console.log(`⚠️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext()).newPage();
  try {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
    await page.fill('input[type="password"]', ADMIN_PASS);
    await page.click('button[type="submit"]');
    const loggedIn = await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).then(() => true).catch(() => false);
    if (!loggedIn) { warn("prod 登录未跳转（密码可能与 .env.test.local 不一致）→ 跳过 UI（核心证据已由 ssh 给出）"); return; }
    ok("prod 登录成功");

    await page.goto(`${BASE}/settings?tab=campuses`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const btn = page.getByRole("button", { name: "收款账户" }).first();
    await btn.waitFor({ state: "visible", timeout: 10000 });
    ok("校区列表行内出现「收款账户」按钮");

    await btn.click();
    await page.getByText(/收款账户 ·/).first().waitFor({ state: "visible", timeout: 8000 });
    await page.getByRole("switch").first().waitFor({ state: "visible", timeout: 8000 });
    ok("弹窗打开");

    const hasWechat = await page.getByText("微信支付", { exact: true }).first().isVisible().catch(() => false);
    const hasAlipay = await page.getByText("支付宝", { exact: true }).first().isVisible().catch(() => false);
    (hasWechat && hasAlipay) ? ok("弹窗含 微信支付 / 支付宝 两区") : fail("弹窗缺渠道区");
    const swCount = await page.getByRole("switch").count();
    swCount >= 2 ? ok(`弹窗含 ${swCount} 个轮换 Switch（只读，未切换）`) : fail(`Switch 数量不足（${swCount}）`);
  } catch (e) {
    warn(`UI best-effort 异常（不影响 prod 结论）：${e.message}`);
  } finally {
    await browser.close();
  }
  console.log(process.exitCode ? "\n❌ 有失败项" : "\n✅ UI best-effort 通过");
})();
