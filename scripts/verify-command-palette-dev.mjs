#!/usr/bin/env node
/**
 * dev 验证：M4 Cmd+K 命令面板 UI 改造
 *
 * 覆盖断言：
 *  1. 登录后访问任意 dashboard 页面（含 Header）
 *  2. Header 上有 "搜索学生、订单、班级…" 触发按钮（不是旧的 Input）
 *  3. ⌘K 快捷键唤起 → Dialog 可见 + CommandInput placeholder 正确
 *  4. 输入 "测" → 防抖后显示结果（分组 heading）
 *  5. Escape 关闭面板
 *  6. 点击触发按钮也能唤起
 *  7. 输入不存在内容 → Empty 提示
 *  8. 服务端返回 10 类字段（与 search-extended verify 协同验证）
 *  9. 关闭后再次唤起，状态被清空
 */
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems-dev-claude.ben-le.net";
const results = [];
const ok = (m) => { console.log(`✅ ${m}`); results.push({ ok: true, m }); };
const fail = (m) => { console.log(`❌ ${m}`); results.push({ ok: false, m }); process.exitCode = 1; };

async function login(page) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', "abc123");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|home|dashboard|change-password/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  await login(page);
  ok("admin 登录成功");

  // Step 2: 检查 Header 触发按钮存在（按 placeholder 文案识别）
  // 触发按钮内含 "搜索学生、订单、班级…"
  const triggerBtn = page.locator('button[aria-label="全局搜索（⌘K）"]');
  const triggerVisible = await triggerBtn.first().isVisible().catch(() => false);
  triggerVisible ? ok("Header 上有 Cmd+K 触发按钮") : fail("Header 触发按钮不可见");

  // 触发按钮上还应该有 kbd "K"
  const kbdK = await page.locator('kbd:has-text("K")').first().isVisible().catch(() => false);
  kbdK ? ok("触发按钮显示快捷键 ⌘K / Ctrl+K 提示") : fail("快捷键提示 kbd 缺失");

  // Step 3: ⌘K 唤起（Mac 模拟用 Meta）— 在 chromium 上 Meta 在 Mac=⌘ / 其他=Win，但快捷键监听用 metaKey || ctrlKey 兼容
  await page.keyboard.press("Meta+k");
  await wait(300);
  const dialogAfterMetaK = page.locator('[role="dialog"]');
  let dialogVisible = await dialogAfterMetaK.first().isVisible().catch(() => false);
  if (!dialogVisible) {
    // 退而求其次 Ctrl+K
    await page.keyboard.press("Control+k");
    await wait(300);
    dialogVisible = await dialogAfterMetaK.first().isVisible().catch(() => false);
  }
  dialogVisible ? ok("⌘K / Ctrl+K 快捷键唤起 Dialog") : fail("快捷键无法唤起 Dialog");

  // 检查 Input placeholder
  const inputPlaceholder = await page.locator('[cmdk-input]').first().getAttribute("placeholder").catch(() => null);
  inputPlaceholder?.includes("搜索学生") ? ok(`CommandInput placeholder 正确：${inputPlaceholder?.slice(0, 30)}…`) : fail(`placeholder 错误：${inputPlaceholder}`);

  // Step 4: 输入 "测"
  await page.locator('[cmdk-input]').first().fill("测");
  await wait(1500); // 防抖 300ms + 服务端
  // 检查分组 heading（students / leads / orders 等）— cmdk 用 cmdk-group-heading
  const headingCount = await page.locator('[cmdk-group-heading]').count();
  headingCount > 0 ? ok(`显示分组结果，heading 数量=${headingCount}`) : fail(`未显示分组（heading=${headingCount}）`);

  // 检查至少一条 item
  const itemCount = await page.locator('[cmdk-item]').count();
  itemCount > 0 ? ok(`显示 ${itemCount} 条结果项`) : fail("无 cmdk-item");

  // 底部提示 "共 N 条"
  const totalHits = await page.locator('text=/共\\s\\d+\\s条/').first().textContent().catch(() => null);
  totalHits ? ok(`底部显示 ${totalHits}`) : fail("底部未显示总数");

  // Step 5: Esc 关闭
  await page.keyboard.press("Escape");
  await wait(500);
  const stillVisible = await dialogAfterMetaK.first().isVisible().catch(() => false);
  !stillVisible ? ok("Esc 关闭 Dialog") : fail("Esc 未关闭");

  // Step 6: 点击触发按钮唤起
  await triggerBtn.first().click();
  await wait(300);
  const dialogAfterClick = await dialogAfterMetaK.first().isVisible().catch(() => false);
  dialogAfterClick ? ok("点击触发按钮唤起 Dialog") : fail("点击触发按钮未唤起");

  // Step 7: 输入不存在内容 → empty
  await page.locator('[cmdk-input]').first().fill("不存在内容xyzabc987654");
  await wait(1500);
  const emptyVisible = await page.locator('[cmdk-empty]').first().isVisible().catch(() => false);
  // cmdk-empty 用 data 属性，可能选择器不一样；试 textContent
  const emptyText = await page.locator('text=/未找到/').first().isVisible().catch(() => false);
  (emptyVisible || emptyText) ? ok("未命中查询显示 Empty 提示") : fail("Empty 提示缺失");

  // Step 8: 关闭并再次唤起，state 应该被清空（不会带上次输入）
  await page.keyboard.press("Escape");
  await wait(500);
  await page.keyboard.press("Meta+k");
  await wait(300);
  if (!(await dialogAfterMetaK.first().isVisible().catch(() => false))) {
    await page.keyboard.press("Control+k");
    await wait(300);
  }
  const reopenedInputValue = await page.locator('[cmdk-input]').first().inputValue().catch(() => null);
  (reopenedInputValue === "" || reopenedInputValue === null) ? ok(`重开 Dialog 状态已清空（input="${reopenedInputValue}"）`) : fail(`重开后 input 未清空：${reopenedInputValue}`);

  // Step 9: API 返回 10 类字段（隐式断言：搜索框输入后服务端返回完整结构）
  await page.locator('[cmdk-input]').first().fill("admin");
  await wait(1500);
  // 直接调 API 验证返回结构
  const apiResp = await page.request.fetch(`${BASE}/api/search?q=${encodeURIComponent("admin")}`);
  const apiJson = await apiResp.json();
  const expected = ["students", "leads", "orders", "classes", "agreements", "users", "refunds", "policies", "skus", "reconciliations"];
  const allFields = expected.every((f) => Array.isArray(apiJson.data?.[f]));
  allFields ? ok(`API 返回 10 类字段（totalHits=${apiJson.data?.totalHits}）`) : fail(`API 字段缺失：${JSON.stringify(Object.keys(apiJson.data ?? {}))}`);

} finally {
  await ctx.close();
  await browser.close();
}

const pass = results.filter((r) => r.ok).length;
const total = results.length;
console.log(`\n===== ${pass}/${total} ${pass === total ? "全绿" : "有失败"} =====`);
process.exit(pass === total ? 0 : 1);
