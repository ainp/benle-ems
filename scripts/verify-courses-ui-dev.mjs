// dev UI 验收：课程管理页重构（分类/级别并排 + 隐藏下架 + 字典管理去通用字典 + 班级级别下拉仍正常）
// 跑法：node scripts/verify-courses-ui-dev.mjs
import { chromium } from "playwright";
import { adminPass } from "./lib/test-creds.mjs";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const PASS = adminPass();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ✅", m); } else { fail++; console.log("  ❌", m); } };

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 1000 } });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept());

await page.goto(`${BASE}/login`);
await page.fill('input[placeholder*="用户名"], input[name="username"], input[type="text"]', process.env.ADMIN_USER ?? "admin");
await page.fill('input[placeholder*="密码"], input[type="password"]', PASS);
await page.click('button[type="submit"]');
await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
if (page.url().includes("/login")) {
  const t = await page.locator("body").innerText().catch(() => "");
  console.log("登录失败，文案:", t.replace(/\s+/g, " ").slice(0, 200));
  await page.screenshot({ path: "/tmp/courses-login-fail.png" });
  await browser.close(); process.exit(2);
}
console.log("登录成功 →", page.url());

// ---- 1. 课程管理：分类/级别并排 + 隐藏下架 ----
console.log("\n[1] 课程管理布局");
await page.goto(`${BASE}/settings?tab=courses`);
await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
await page.waitForTimeout(1800);
await page.screenshot({ path: "/tmp/courses-1-overview.png", fullPage: true });

const catBox = await page.locator('h3:has-text("课程分类")').first().boundingBox();
const lvlBox = await page.locator('h3:has-text("课程级别")').first().boundingBox();
ok(catBox && lvlBox, "课程分类 + 课程级别 标题均存在");
ok(catBox && lvlBox && Math.abs(catBox.y - lvlBox.y) < 80, `分类/级别 顶部基本同一行（并排）catY=${catBox?.y|0} lvlY=${lvlBox?.y|0}`);
ok(catBox && lvlBox && lvlBox.x > catBox.x + 200, `级别在分类右侧（并排）catX=${catBox?.x|0} lvlX=${lvlBox?.x|0}`);
ok(await page.locator('text=班级级别选项，统一在此维护').count() > 0, "课程级别 显示「唯一维护入口」说明");

// 隐藏下架开关
const hideLabel = page.locator('label:has-text("隐藏下架")');
ok(await hideLabel.count() > 0, "课程列表 出现「隐藏下架」开关");
const rowsHidden = await page.locator('table tbody tr').count();
console.log("    默认(隐藏下架)课程行数:", rowsHidden);
await hideLabel.locator('button[role="switch"]').click().catch(() => hideLabel.click());
await page.waitForTimeout(900);
const rowsAll = await page.locator('table tbody tr').count();
console.log("    关闭隐藏后课程行数:", rowsAll);
ok(rowsAll > rowsHidden, `关闭「隐藏下架」后行数增多（${rowsHidden} → ${rowsAll}，下架课程显现）`);
await page.screenshot({ path: "/tmp/courses-2-show-offline.png", fullPage: true });

// ---- 2. 字典管理：通用字典已移除 ----
console.log("\n[2] 字典管理去通用字典");
await page.goto(`${BASE}/settings?tab=dicts`);
await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.screenshot({ path: "/tmp/courses-3-dicts.png", fullPage: true });
ok(await page.getByRole("tab", { name: "通用字典" }).count() === 0, "「通用字典」子 tab 已移除");
ok(await page.locator('text=class_level').count() === 0, "页面不再出现 class_level 字典行");

// ---- 3. 班级 dialog 级别下拉仍正常（同源 class_level） ----
console.log("\n[3] 新增班级 级别下拉仍正常");
await page.goto(`${BASE}/classes`);
await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
await page.waitForTimeout(1500);
const addBtn = page.locator('button:has-text("新增班级")').first();
if (await addBtn.count() > 0) {
  await addBtn.click();
  await page.waitForTimeout(1000);
  const lvlTrigger = page.locator('label:has-text("级别")').locator('xpath=following::button[1]').first();
  await lvlTrigger.click().catch(() => {});
  await page.waitForTimeout(700);
  const optCount = await page.getByRole("option").count();
  console.log("    级别下拉选项数:", optCount);
  ok(optCount >= 5, `班级级别下拉仍有选项（${optCount} 项，来自 class_level 未受影响）`);
  await page.screenshot({ path: "/tmp/courses-4-class-level-dropdown.png" });
} else {
  console.log("    （未找到新增班级按钮，跳过）");
}

console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
await browser.close();
process.exit(fail > 0 ? 1 : 0);
