// 一次性修复脚本：触发生产 /api/admin/repair-orphan-period-transfers
// 仅 super_admin 可执行
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const USER = process.env.ADMIN_USER ?? "admin";
const PASS = process.env.ADMIN_PASS ?? (BASE.includes("ben-le.cn") ? "abc123abc" : "abc123");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  console.log(`✅ 登录 ${BASE}`);

  const result = await page.evaluate(async () => {
    const r = await fetch("/api/admin/repair-orphan-period-transfers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    return { status: r.status, body: await r.json() };
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.body?.success) process.exitCode = 1;
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
