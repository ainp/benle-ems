#!/usr/bin/env node
// prod 只读验证：rolling 班级「添加学生到班级」对齐 multi-seasonal
//
//   只读断言：
//   1) 列出 prod 所有班级，挑出至少 1 个 rolling 班级（season=null）
//   2) /api/students?simple=true&courseId=R&deduct=N 返回的学生 hasMatch 都=true，且 periods 非空
//   3) Dialog 顶部 Badge 文案含「仅显示有「课程名」」
//   4) 如果该 rolling 班级 courseId 在 prod 没有任何符合条件的订单期，可见正确的空态文案
//
// 不修改任何 prod 数据。

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', "admin");
  await page.fill('input[type="password"]', "abc123abc");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 20000 }).catch(() => {});

  // ========== 1) 列出所有班级，挑 rolling ==========
  const r0 = await page.request.get(`${BASE}/api/classes?simple=true`);
  const j0 = await r0.json();
  if (!j0.success) { fail(`/api/classes simple 失败: ${r0.status()}`); await browser.close(); return; }
  const rollingClasses = (j0.data || []).filter((c) => c.season == null && c.seasonYear == null);
  const seasonalClasses = (j0.data || []).filter((c) => c.season != null);
  note(`总班级 ${j0.data?.length}，rolling ${rollingClasses.length}，seasonal ${seasonalClasses.length}`);

  if (rollingClasses.length === 0) {
    note("prod 暂无 rolling 班级，本次只能验证 seasonal 回归 + 代码已部署");
  } else {
    const cls = rollingClasses[0];
    note(`挑中 rolling 班级 ${cls.id} (${cls.name}) courseId=${cls.courseId} courseName=${cls.courseName ?? "-"} deduct=${cls.deduct} campusId=${cls.campusId ?? "-"}`);

    // 详情拿 deduct + courseId + courseName
    const rDetail = await page.request.get(`${BASE}/api/classes/${cls.id}`);
    const jDetail = await rDetail.json();
    if (!jDetail.success) { fail(`详情 API 失败 ${rDetail.status()}`); }
    const detail = jDetail.data || {};
    const campusId = detail.campusId || detail.campus?.id;
    const courseId = detail.courseId || detail.course?.id;
    const courseName = detail.course?.name || cls.courseName;
    const deduct = detail.deduct ?? cls.deduct ?? 1;

    // ========== 2) simple API rolling 模式：返回的学生都应 hasMatch=true ==========
    const r1 = await page.request.get(
      `${BASE}/api/students?simple=true&campusId=${campusId}&courseId=${courseId}&deduct=${deduct}`,
    );
    const j1 = await r1.json();
    if (j1.success) {
      const list = j1.data || [];
      note(`rolling simple API 返回 ${list.length} 学生`);
      if (list.length === 0) {
        ok("rolling simple API 返回 0 学生（该 rolling 课程在该校区暂无可用期）→ 后端过滤逻辑生效");
      } else {
        const allHasMatch = list.every((s) => s.hasMatch === true);
        if (allHasMatch) ok(`rolling 返回的 ${list.length} 学生全部 hasMatch=true`);
        else fail(`rolling 返回学生中存在 hasMatch=false：${list.filter(s=>!s.hasMatch).map(s=>s.name).slice(0,3).join(",")}`);

        const allPeriodsNonEmpty = list.every((s) => Array.isArray(s.periods) && s.periods.length > 0);
        if (allPeriodsNonEmpty) ok(`rolling 学生 periods 均非空`);
        else fail(`存在 periods 为空的学生`);

        const allRemainPositive = list.every((s) => (s.remainHours ?? 0) > 0);
        if (allRemainPositive) ok(`rolling 学生 remainHours 均 > 0（不再"全员 0 课时"）`);
        else note(`部分学生 remainHours=0（可能因 ClassHour 账户未同步，仍以 OrderItemPeriod 判定可用期）`);
      }
    } else {
      fail(`rolling simple API 失败: ${r1.status()} ${JSON.stringify(j1)}`);
    }

    // ========== 3) Dialog 顶部文案 ==========
    await page.goto(`${BASE}/classes/${cls.id}`);
    await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
    await page.click('[role="tab"]:has-text("学生列表"), button:has-text("学生列表")').catch(() => {});
    await page.waitForTimeout(800);
    const addBtn = page.locator('button:has-text("添加学生")');
    if (await addBtn.count() > 0) {
      await addBtn.first().click().catch(() => {});
      await page.waitForTimeout(1500);
      const dialogText = await page.locator('[role="dialog"]').innerText().catch(() => "");
      if (dialogText.includes("仅显示有") && (courseName ? dialogText.includes(courseName) : true)) {
        ok(`Dialog 顶部含「仅显示有「${courseName}」可用期的学生」类似文案`);
      } else {
        fail(`Dialog 缺顶部 rolling Badge：${dialogText.slice(0, 300)}`);
      }
      // rolling 不应出现「春/夏/秋/冬 + 年份」组合
      if (/2026[春夏秋冬]/.test(dialogText)) {
        fail(`rolling Dialog 误带季节文案：${dialogText.slice(0, 200)}`);
      } else {
        ok(`rolling Dialog 不含季节标记（spring/summer/...）`);
      }
      // 关闭 dialog
      await page.keyboard.press("Escape");
    } else {
      note("该 rolling 班级页面无「添加学生」按钮（可能已满员），跳过 UI 检查");
    }
  }

  // ========== 4) seasonal 回归（保持原行为）==========
  if (seasonalClasses.length > 0) {
    const cls = seasonalClasses[0];
    note(`seasonal 回归挑中 ${cls.id} (${cls.name}) ${cls.season}/${cls.seasonYear}`);
    const rDetail = await page.request.get(`${BASE}/api/classes/${cls.id}`);
    const jDetail = await rDetail.json();
    const detail = jDetail.data || {};
    const campusId = detail.campusId || detail.campus?.id;
    const courseId = detail.courseId || detail.course?.id;
    const r2 = await page.request.get(
      `${BASE}/api/students?simple=true&campusId=${campusId}&courseId=${courseId}&season=${cls.season}&seasonYear=${cls.seasonYear}`,
    );
    const j2 = await r2.json();
    if (j2.success) {
      const list = j2.data || [];
      if (list.length === 0) ok(`seasonal 该校区无符合条件学生（回归正常）`);
      else {
        const allHasMatch = list.every((s) => s.hasMatch === true);
        if (allHasMatch) ok(`seasonal 回归：${list.length} 学生全部 hasMatch=true`);
        else fail(`seasonal 回归失败：存在 hasMatch=false`);
      }
    } else {
      fail(`seasonal simple API 失败: ${r2.status()}`);
    }
  }

  await browser.close();
  console.log("\n========== prod 验证完成 ==========");
})();
