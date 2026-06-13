import { adminPass } from "./lib/test-creds.mjs";
// 一次性触发生产 DB 重排：所有有 active 转期的 OrderItem
import { chromium } from "playwright";
const BASE = "https://ems.ben-le.cn";
const PASS = adminPass();

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', "admin");
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  console.log("✅ 登录");

  const result = await page.evaluate(async () => {
    const r = await fetch("/api/admin/reseq-transferred-periods", { method: "POST" });
    return { status: r.status, body: await r.json() };
  });
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
