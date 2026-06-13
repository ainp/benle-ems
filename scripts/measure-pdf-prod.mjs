import { adminPass } from "./lib/test-creds.mjs";
import { chromium } from "playwright";
const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await ctx.newPage();
await page.goto(`${BASE}/login`);
await page.fill('input[name="username"], input[type="text"]', "admin");
await page.fill('input[type="password"]', adminPass());
await page.click('button[type="submit"]');
await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});
await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});

async function measure(url, label) {
  const result = await page.evaluate(async (u) => {
    const t0 = performance.now();
    const r = await fetch(u);
    const ttfb = performance.now() - t0;
    const buf = await r.arrayBuffer();
    const total = performance.now() - t0;
    return { status: r.status, ttfb: Math.round(ttfb), total: Math.round(total), kb: Math.round(buf.byteLength / 1024) };
  }, url);
  console.log(`${label} → HTTP ${result.status} | TTFB ${result.ttfb}ms | total ${result.total}ms | ${result.kb} KB`);
}

// 跑两次：冷启动 + 热查询
console.log("=== 第一次（冷）===");
await measure("/api/reports/exec/weekly-pdf", "周报");
await measure("/api/reports/exec/monthly-pdf", "月报");
await measure("/api/reports/exec/yearly-pdf", "年报");
console.log("=== 第二次（热）===");
await measure("/api/reports/exec/weekly-pdf", "周报");
await measure("/api/reports/exec/monthly-pdf", "月报");
await measure("/api/reports/exec/yearly-pdf", "年报");
await browser.close();
