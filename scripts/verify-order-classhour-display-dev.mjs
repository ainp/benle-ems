/**
 * A1 真实 UI 验证（dev）：订单详情「课时账户」按账户池口径显示。
 *   方恩瞳 o202606021425511（已激活迁移单，旧显示 0/0）→ 应显示「正规课 · 本单购买 40 课时 · 剩 38 / 40」
 *   龙维燊 o202606061821521（未激活）→ 应显示「本单购买 40 课时 · 剩 40 / 40」
 * 凭证走 test-creds helper（绝不硬编码）。
 */
import { adminPass } from "./lib/test-creds.mjs";
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const FANG = "cmqjhia4209r1xrie0mnvkmch"; // 方恩瞳 o202606021425511
const LONG = "cmqjhiae909rxxriebfq6wqcz"; // 龙维燊 o202606061821521

let pass = 0, fail = 0;
const ok = (l) => { pass++; console.log("  ✅", l); };
const bad = (l, d = "") => { fail++; console.log("  ❌", l, d); };

async function cardText(page, id) {
  await page.goto(`${BASE}/orders/${id}`);
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  // 课时账户在支付信息卡内或独立卡；取整页文本断言（稳）
  await page.getByText("课时账户").first().waitFor({ timeout: 8000 }).catch(() => {});
  return await page.locator("body").innerText();
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  console.log("admin 已登录\n");

  // 方恩瞳
  const t1 = await cardText(page, FANG);
  console.log("方恩瞳 订单页课时账户相关文本片段：");
  console.log("  " + (t1.match(/课时账户[\s\S]{0,120}/)?.[0]?.replace(/\n+/g, " | ") ?? "(未匹配)"));
  if (/本单购买\s*40\s*课时/.test(t1)) ok("方恩瞳 显示「本单购买 40 课时」"); else bad("方恩瞳 缺「本单购买 40 课时」");
  if (/剩\s*38\s*\/\s*40/.test(t1)) ok("方恩瞳 显示账户池「剩 38 / 40」（修复前是 0/0）"); else bad("方恩瞳 缺「剩 38 / 40」");
  if (/正规课/.test(t1)) ok("方恩瞳 正规课账户徽标"); else bad("方恩瞳 缺正规课徽标");
  if (!/剩\s*0\s*\/\s*0/.test(t1.match(/课时账户[\s\S]{0,200}/)?.[0] ?? "")) ok("方恩瞳 课时账户区不再出现 0/0"); else bad("方恩瞳 仍出现 0/0");

  // 龙维燊
  const t2 = await cardText(page, LONG);
  console.log("\n龙维燊 订单页课时账户相关文本片段：");
  console.log("  " + (t2.match(/课时账户[\s\S]{0,120}/)?.[0]?.replace(/\n+/g, " | ") ?? "(未匹配)"));
  if (/本单购买\s*40\s*课时/.test(t2)) ok("龙维燊 显示「本单购买 40 课时」"); else bad("龙维燊 缺「本单购买 40 课时」");
  if (/剩\s*40\s*\/\s*40/.test(t2)) ok("龙维燊 显示账户池「剩 40 / 40」"); else bad("龙维燊 缺「剩 40 / 40」");
} finally {
  await browser.close();
}
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
