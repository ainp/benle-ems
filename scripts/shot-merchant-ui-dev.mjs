// dev UI 截图验收：收款账户 tab + 新增 dialog + 端到端创建/清理
// 跑法：node scripts/shot-merchant-ui-dev.mjs
import { chromium } from "playwright";
import { adminPass } from "./lib/test-creds.mjs";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const PASS = adminPass();

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept()); // window.confirm 自动接受（删除清理）

await page.goto(`${BASE}/login`);
await page.fill('input[placeholder*="用户名"], input[name="username"], input[type="text"]', process.env.ADMIN_USER ?? "admin");
await page.fill('input[placeholder*="密码"], input[type="password"]', PASS);
await page.click('button[type="submit"]');
await page.waitForTimeout(3500);
console.log("login → url:", page.url());
if (page.url().includes("/login")) {
  const t = await page.locator("body").innerText().catch(() => "");
  console.log("仍在登录页，文案:", t.replace(/\s+/g, " ").slice(0, 240));
  await page.screenshot({ path: "/tmp/login-result.png" });
  await browser.close();
  process.exit(2);
}

await page.goto(`${BASE}/settings?tab=merchant-accounts`);
await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.screenshot({ path: "/tmp/merchant-ui-1-list.png" });
console.log("shot1 list");

// 打开新增 dialog
await page.click('button:has-text("新增收款账户")');
await page.waitForTimeout(800);
await page.screenshot({ path: "/tmp/merchant-ui-2-dialog.png" });
console.log("shot2 dialog");

// 填表单：校区(第一个 combobox) → 名称 → credentialRef
try {
  await page.getByRole("combobox").first().click();
  await page.waitForTimeout(400);
  await page.getByRole("option").first().click();
  await page.fill('input[placeholder*="微信商户"]', "UI验收-珠海微信");
  await page.fill('input[placeholder*="ZHUHAI"]', "ZHUHAI");
  await page.waitForTimeout(400);
  await page.screenshot({ path: "/tmp/merchant-ui-3-filled.png" });
  console.log("shot3 filled");

  await page.click('button:has-text("创建")');
  await page.waitForTimeout(1800);
  await page.screenshot({ path: "/tmp/merchant-ui-4-created.png" });
  console.log("shot4 created");

  // 清理：删除刚建账户（带 session cookie 的页面内 fetch）
  const cleaned = await page.evaluate(async () => {
    const r = await fetch("/api/merchant-accounts");
    const j = await r.json();
    const acct = (j.data || []).find((a) => a.name === "UI验收-珠海微信");
    if (acct) { await fetch(`/api/merchant-accounts?id=${acct.id}`, { method: "DELETE" }); return acct.id; }
    return null;
  });
  console.log("cleaned account:", cleaned);
} catch (e) {
  console.log("fill/submit error:", e.message);
}

await browser.close();
console.log("done");
