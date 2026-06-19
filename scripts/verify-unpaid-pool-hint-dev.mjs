// dev UI 验收：未支付订单详情页课时账户池加「本单未支付」提示文案
// 场景：陈煜彬同课程两单 —— 未支付单 o202605312209541(status=0) + 已支付姊妹单 o202605312228011(status=10)
// 账户池 30 课时来自已支付单；未支付单页应出现提示，已支付单页不出现。
// 跑法：node scripts/verify-unpaid-pool-hint-dev.mjs
import { chromium } from "playwright";
import { adminPass } from "./lib/test-creds.mjs";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const PASS = adminPass();
const UNPAID_ID = "cmqjhia0b09qpxrie7jvcvs5x"; // o202605312209541 status=0 待支付
const PAID_ID = "cmqjhia2709qvxrieblnf7qn3";   // o202605312228011 status=10 已对账（账户池课时真正来源）
const HINT = "本单尚未支付";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ✅", m); } else { fail++; console.log("  ❌", m); } };

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 1000 } });
const page = await ctx.newPage();

await page.goto(`${BASE}/login`);
await page.fill('input[placeholder*="用户名"], input[name="username"], input[type="text"]', process.env.ADMIN_USER ?? "admin");
await page.fill('input[placeholder*="密码"], input[type="password"]', PASS);
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
if (page.url().includes("/login")) { console.log("登录失败"); await browser.close(); process.exit(2); }
console.log("登录成功 →", page.url());

// [1] 未支付订单：提示文案应出现，且账户池余额块也在
console.log("\n[1] 未支付订单 o202605312209541（应出现提示）");
await page.goto(`${BASE}/orders/${UNPAID_ID}`);
await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.screenshot({ path: "/tmp/unpaid-pool-hint.png", fullPage: true });
const bodyU = await page.locator("body").innerText();
ok(bodyU.includes("待支付"), "订单状态为待支付");
ok(bodyU.includes("该生正规课账户余额"), "显示账户池余额块（账户池口径）");
ok(bodyU.includes(HINT), `出现未支付提示文案「${HINT}…」`);

// [2] 已支付姊妹单：账户池块在，但提示文案不应出现
console.log("\n[2] 已支付订单 o202605312228011（对照，不应出现提示）");
await page.goto(`${BASE}/orders/${PAID_ID}`);
await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.screenshot({ path: "/tmp/paid-no-hint.png", fullPage: true });
const bodyP = await page.locator("body").innerText();
ok(bodyP.includes("该生正规课账户余额"), "已支付单也显示账户池余额块");
ok(!bodyP.includes(HINT), "已支付单不出现未支付提示文案（对照成立）");

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
await browser.close();
process.exit(fail ? 1 : 0);
