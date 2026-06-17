#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright + API 验证（dev）：双账户「添加学生」弹窗 + 班级表单文案 + 详情头部
//
// 用户反馈两点：
//   1) 班级表单课程下拉占位符「选择课程（旧体系含季节学年）」突兀 → 改「选择课程 / 品类」
//   2) 现行体系班级（正规课）「添加学生」弹窗应按正规课账户余额（≥ 扣课时）筛选，
//      而非展示全部学生 0 课时
//
// 用现有数据（不创建/不删除任何数据，规避 lessons #310）：
//   - 测试班级 C202606177637（cmqhqkx5k0001o601s1tlax77）：英文戏剧课程 / 正规课 / deduct=2
//   - 学生 吴凯澄（cmqdn9f1r06mtxr3omps85rpg）：seed-cat-en-drama 正规课 220 / 假期课 30

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

const CLASS_ID = "cmqhqkx5k0001o601s1tlax77"; // 测试班级（英文戏剧/正规课/deduct=2）
const CAMPUS_ID = "cmqdn99x00002xrywsqoyltem"; // 印象城旗舰校区
const ROOT_CAT = "seed-cat-en-drama"; // 英文戏剧课程顶级品类
const STU_WU = "cmqdn9f1r06mtxr3omps85rpg"; // 吴凯澄

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // ========== 测试 1：simple API 账户分支（regular）— 吴凯澄命中 220，0 余额学生被过滤 ==========
  const regResp = await page.request.get(
    `${BASE}/api/students?simple=true&campusId=${CAMPUS_ID}&categoryId=${ROOT_CAT}&accountType=regular&deduct=2`,
  );
  const regJson = await regResp.json();
  if (!regJson.success) { fail(`regular simple API 失败 ${regResp.status()}: ${JSON.stringify(regJson)}`); }
  else {
    const wu = regJson.data.find((s) => s.id === STU_WU);
    if (wu) ok(`正规课账户查询命中 吴凯澄（remainHours=${wu.remainHours}）`);
    else fail(`正规课账户查询应命中 吴凯澄，实际未命中：${JSON.stringify(regJson.data.map((s) => s.id))}`);
    if (wu?.remainHours === 220) ok("吴凯澄 正规课余额 = 220（160+60 跨子课程账户池汇总）");
    else fail(`吴凯澄 正规课余额应为 220，实际 ${wu?.remainHours}`);
    // 账户分支返回的所有学生余额必须 ≥ deduct(2)
    const belowDeduct = regJson.data.filter((s) => s.remainHours < 2);
    if (belowDeduct.length === 0) ok(`账户分支严格过滤：返回 ${regJson.data.length} 人均余额 ≥ 2（无 0 课时学生）`);
    else fail(`账户分支不该返回余额 < 2 的学生，实际 ${belowDeduct.length} 人：${JSON.stringify(belowDeduct.map((s) => s.id))}`);
    // 账户分支不返回 period 明细
    if (wu && Array.isArray(wu.periods) && wu.periods.length === 0) ok("账户分支 periods=[]（现行体系不按期绑班）");
    else fail(`账户分支 periods 应为空，实际 ${JSON.stringify(wu?.periods)}`);
  }

  // ========== 测试 2：simple API 账户分支（holiday）— 吴凯澄命中 30 ==========
  const holResp = await page.request.get(
    `${BASE}/api/students?simple=true&campusId=${CAMPUS_ID}&categoryId=${ROOT_CAT}&accountType=holiday&deduct=2`,
  );
  const holJson = await holResp.json();
  if (holJson.success) {
    const wu = holJson.data.find((s) => s.id === STU_WU);
    if (wu?.remainHours === 30) ok("假期课账户查询命中 吴凯澄 余额 = 30（账户隔离：正规≠假期）");
    else fail(`假期课账户 吴凯澄 余额应为 30，实际 ${wu?.remainHours}`);
  } else { fail(`holiday simple API 失败 ${holResp.status()}`); }

  // ========== 测试 3：班级详情头部「课程」字段渲染 品类 + 正规课 Badge（原来是 "-"）==========
  await page.goto(`${BASE}/classes/${CLASS_ID}`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const detailText = await page.locator("body").innerText().catch(() => "");
  if (detailText.includes("英文戏剧课程") && detailText.includes("正规课")) ok("班级详情头部「课程」渲染：英文戏剧课程 + 正规课 Badge");
  else fail(`详情头部缺品类/正规课：${detailText.slice(0, 400)}`);

  // ========== 测试 4：添加学生弹窗 — 吴凯澄 + 220课时可见，账户筛选提示 ==========
  await page.click('button:has-text("学生列表")').catch(() => {});
  await page.waitForTimeout(500);
  await page.click('button:has-text("添加学生")').catch(() => {});
  await page.waitForTimeout(1200);
  const dialogText = await page.locator('[role="dialog"]').innerText().catch(() => "");
  if (dialogText.includes("吴凯澄")) ok("弹窗显示 吴凯澄（有正规课余额）");
  else fail(`弹窗应显示 吴凯澄：${dialogText.slice(0, 400)}`);
  if (dialogText.includes("220课时")) ok("弹窗显示 吴凯澄 余额 220课时（正规课账户口径，非 0）");
  else fail(`弹窗应显示 220课时：${dialogText.slice(0, 400)}`);
  if (dialogText.includes("正规课") && dialogText.includes("余额")) ok("弹窗顶部账户筛选提示「仅显示『正规课』余额 ≥ 2 课时的学生」");
  else fail(`弹窗缺账户筛选提示：${dialogText.slice(0, 400)}`);

  // ========== 测试 5：班级表单课程下拉占位符文案修正 ==========
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.click('button:has-text("新增班级")').catch(() => {});
  await page.waitForTimeout(1000);
  const newDialogText = await page.locator('[role="dialog"]').innerText().catch(() => "");
  if (newDialogText.includes("选择课程 / 品类")) ok("新增班级课程下拉占位符 = 「选择课程 / 品类」");
  else if (newDialogText.includes("旧体系含季节学年")) fail("占位符仍是旧文案「旧体系含季节学年」");
  else note(`占位符文案：${newDialogText.slice(0, 200)}`);

  await browser.close();
  console.log("\n========== 验证完成 ==========");
})();
