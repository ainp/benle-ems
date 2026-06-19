/**
 * 迁移合同回填 + 按需 PDF 验证（prod）—— 目标订单 o202606061033111。
 * order.id / agreement id 经环境变量传入（prod cuid ≠ dev，由调用方 psql 查好）：
 *   ORDER_ID, AG_AUTUMN, AG_SPRING
 * 凭证走 test-creds（dev/prod 同源）。BASE 默认 https://ems.ben-le.cn。
 */
import { adminPass } from "./lib/test-creds.mjs";
import { chromium } from "playwright";
import { writeFileSync } from "fs";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ORDER_ID = process.env.ORDER_ID;
const AG_AUTUMN = process.env.AG_AUTUMN;
const AG_SPRING = process.env.AG_SPRING;
if (!ORDER_ID || !AG_AUTUMN || !AG_SPRING) {
  console.error("需 env ORDER_ID / AG_AUTUMN / AG_SPRING");
  process.exit(2);
}

let pass = 0, fail = 0;
const ok = (l) => { pass++; console.log("  ✅", l); };
const bad = (l, d = "") => { fail++; console.log("  ❌", l, d); };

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

  await page.goto(`${BASE}/orders/${ORDER_ID}`);
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.getByText("合同").first().waitFor({ timeout: 10000 }).catch(() => {});
  const txt = await page.locator("body").innerText();

  console.log("【订单详情合同卡】");
  if (/26年秋季英文戏剧课程\s*\(第1份\)/.test(txt)) ok("秋季「(第1份)」"); else bad("秋季 第1份 缺失");
  if (/27年春季英文戏剧课程\s*\(第2份\)/.test(txt)) ok("春季「(第2份)」"); else bad("春季 第2份 缺失");
  if (((txt.match(/\(第1份\)/g) || []).length) === 1) ok("「(第1份)」仅 1 次"); else bad("「(第1份)」多次");
  if (/30课时/.test(txt)) ok("课时 30课时"); else bad("缺课时");
  if (/¥3,?750\.00/.test(txt)) ok("金额 ¥3750.00"); else bad("缺金额");
  if (/签署日期\s*2026\/6\/6/.test(txt)) ok("签署日期 2026/6/6"); else bad("签署日期错", txt.match(/签署日期[^\n]*/)?.[0] ?? "");
  if (/查看合同/.test(txt)) ok("「查看合同」按钮"); else bad("缺查看合同");
  if (!/PDF 生成中/.test(txt)) ok("无「PDF 生成中…」"); else bad("仍有 PDF 生成中");

  console.log("\n【按需 PDF 路由】");
  for (const [name, id, file] of [
    ["秋季 第1份", AG_AUTUMN, "/tmp/agreement-autumn-prod.pdf"],
    ["春季 第2份", AG_SPRING, "/tmp/agreement-spring-prod.pdf"],
  ]) {
    const res = await page.request.get(`${BASE}/api/agreements/${id}/pdf`);
    const buf = await res.body();
    const isPdf = buf.slice(0, 5).toString("latin1") === "%PDF-";
    writeFileSync(file, buf);
    if (res.ok() && (res.headers()["content-type"] || "").includes("application/pdf")) ok(`${name} 200 + pdf`);
    else bad(`${name} 响应异常`, `status=${res.status()}`);
    if (isPdf) ok(`${name} 有效 PDF`); else bad(`${name} 非 PDF`);
    if (buf.length > 80_000) ok(`${name} ${(buf.length / 1024).toFixed(0)}KB（含图）`);
    else bad(`${name} 体积偏小 ${(buf.length / 1024).toFixed(0)}KB`);
    console.log(`  📄 ${file}`);
  }
} finally {
  await browser.close();
}
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
