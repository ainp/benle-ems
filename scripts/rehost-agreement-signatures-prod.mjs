/**
 * prod 签名 re-host 驱动：循环调用 admin API 分批把旧 CDN 签名收编到七牛，直到 remaining=0。
 * 用法：node scripts/rehost-agreement-signatures-prod.mjs [--dry]
 *   --dry 只探测候选总数不写。凭证走 test-creds（dev/prod 同源）。
 */
import { adminPass } from "./lib/test-creds.mjs";
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const DRY = process.argv.includes("--dry");
const LIMIT = Number(process.env.LIMIT) || 100; // 单批 ≤100，确保 handler 同步处理在请求超时内完成

const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', adminPass());
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  console.log(`admin 已登录 @ ${BASE}\n`);

  const post = async (b) => {
    const r = await page.request.post(`${BASE}/api/admin/rehost-agreement-signatures`, { data: b, timeout: 600000 });
    return (await r.json().catch(() => ({})))?.data ?? {};
  };

  if (DRY) {
    const d = await post({ dryRun: true, limit: LIMIT });
    console.log(`dry-run：本批可达 ${d.scanned}，外链签名总残量 remaining=${d.remaining}`);
  } else {
    let round = 0, total = 0;
    while (true) {
      round++;
      const d = await post({ dryRun: false, limit: LIMIT });
      total += d.migrated ?? 0;
      console.log(`批 ${round}: 收编 ${d.migrated}/${d.scanned}，累计 ${total}，剩余 remaining=${d.remaining}`);
      if ((d.scanned ?? 0) === 0 || (d.remaining ?? 0) === 0) break;
      if (round > 60) { console.log("⚠️ 超过 60 批，保护性停止"); break; }
    }
    console.log(`\n✅ re-host 完成，累计收编 ${total} 张签名到七牛`);
  }
} finally {
  await browser.close();
}
