/**
 * 迁移合同回填 + 按需 PDF 验证（dev）
 *   订单 o202606061033111（印象城旗舰校区，李芯蕊，秋季+春季两期两合同）
 *   - 订单详情合同卡：第1份/第2份、课程名、30课时、¥3750、查看合同、无「PDF 生成中」
 *   - 按需路由 /api/agreements/{id}/pdf：返回有效 PDF（%PDF + 体积，含签名/盖章）
 * 凭证走 test-creds helper（绝不硬编码）。
 */
import { adminPass } from "./lib/test-creds.mjs";
import { chromium } from "playwright";
import { writeFileSync } from "fs";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";

const ORDER_ID = "cmqjhia5z09r7xrie2kz4b1a4";
const AG_AUTUMN = "cmqjhia8t09rhxrieess3gab2"; // 38138 秋季 第1份
const AG_SPRING = "cmqjhia9o09rjxriecrcyfrdb"; // 38139 春季 第2份

let pass = 0, fail = 0;
const ok = (l) => { pass++; console.log("  ✅", l); };
const bad = (l, d = "") => { fail++; console.log("  ❌", l, d); };

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', adminPass());
  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  console.log("admin 已登录\n");

  // ── 订单详情合同卡 ──
  await page.goto(`${BASE}/orders/${ORDER_ID}`);
  await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
  await page.getByText("合同").first().waitFor({ timeout: 8000 }).catch(() => {});
  const txt = await page.locator("body").innerText();

  console.log("【订单详情合同卡】");
  if (/26年秋季英文戏剧课程\s*\(第1份\)/.test(txt)) ok("秋季合同显示「26年秋季英文戏剧课程 (第1份)」");
  else bad("秋季合同 第1份 文案缺失");
  if (/27年春季英文戏剧课程\s*\(第2份\)/.test(txt)) ok("春季合同显示「27年春季英文戏剧课程 (第2份)」");
  else bad("春季合同 第2份 文案缺失");
  const firstCount = (txt.match(/\(第1份\)/g) || []).length;
  if (firstCount === 1) ok("「(第1份)」只出现 1 次（不再两份都第1份）");
  else bad(`「(第1份)」出现 ${firstCount} 次`);
  if (/30课时/.test(txt)) ok("显示课时数 30课时"); else bad("缺课时数");
  if (/¥3,?750\.00/.test(txt)) ok("显示金额 ¥3750.00"); else bad("缺金额 ¥3750.00");
  if (/签署日期\s*2026\/6\/6/.test(txt)) ok("显示签署日期 2026/6/6"); else bad("缺/错签署日期", txt.match(/签署日期[^\n]*/)?.[0] ?? "");
  if (/查看合同/.test(txt)) ok("「查看合同」按钮存在"); else bad("缺「查看合同」按钮");
  if (!/PDF 生成中/.test(txt)) ok("不再出现「PDF 生成中…」"); else bad("仍有「PDF 生成中…」");

  await page.locator("text=合同 (2 份)").first().scrollIntoViewIfNeeded().catch(() => {});
  await page.screenshot({ path: "/tmp/agreement-card-dev.png", fullPage: true });
  console.log("  📷 合同卡截图 → /tmp/agreement-card-dev.png");

  // ── 按需 PDF 路由 ──
  console.log("\n【按需 PDF 路由】");
  for (const [name, id, file] of [
    ["秋季 第1份", AG_AUTUMN, "/tmp/agreement-autumn-dev.pdf"],
    ["春季 第2份", AG_SPRING, "/tmp/agreement-spring-dev.pdf"],
  ]) {
    const res = await page.request.get(`${BASE}/api/agreements/${id}/pdf`);
    const ctype = res.headers()["content-type"] || "";
    const buf = await res.body();
    const isPdf = buf.slice(0, 5).toString("latin1") === "%PDF-";
    writeFileSync(file, buf);
    if (res.ok() && ctype.includes("application/pdf")) ok(`${name} 路由 200 + application/pdf`);
    else bad(`${name} 路由响应异常`, `status=${res.status()} ctype=${ctype}`);
    if (isPdf) ok(`${name} 是有效 PDF（%PDF 头）`); else bad(`${name} 非 PDF`);
    if (buf.length > 80_000) ok(`${name} 体积 ${(buf.length / 1024).toFixed(0)}KB（含签名/盖章图）`);
    else bad(`${name} 体积偏小 ${(buf.length / 1024).toFixed(0)}KB`, "可能未嵌入图片");
    console.log(`  📄 ${name} PDF → ${file}`);
  }
} finally {
  await browser.close();
}
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
