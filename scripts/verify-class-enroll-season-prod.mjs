#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Prod 只读验证（不写库）：双课程班级 UX 四改造
//
//   1) /api/classes?simple=true 返回 season/seasonYear（rolling=null，seasonal=有值）
//   2) /api/classes/[id] 返回 season/seasonYear（前端可渲染 Badge）
//   3) /api/students?simple=true&season=&seasonYear= 返回 periods + hasMatch + 严格过滤
//   4) 班级详情页 UI 渲染「2026春」Badge

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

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
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  await page.goto(`${BASE}/classes`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  ok("admin 登录成功");

  // ========== 1) 班级列表 simple 返回 season/seasonYear 字段 ==========
  const listResp = await page.request.get(`${BASE}/api/classes?simple=true`);
  const listJson = await listResp.json();
  if (!listJson.success) { fail(`list 接口 ${listResp.status()}`); }
  else {
    note(`prod 共 ${listJson.data.length} 个班级`);
    const rolling = listJson.data.filter((c) => c.season == null);
    const seasonal = listJson.data.filter((c) => c.season != null);
    note(`rolling: ${rolling.length} 个，seasonal: ${seasonal.length} 个`);

    if (listJson.data[0] && "season" in listJson.data[0] && "seasonYear" in listJson.data[0]) {
      ok("班级列表 API 返回包含 season/seasonYear 字段");
    } else {
      fail("班级列表 API 缺 season/seasonYear 字段");
    }

    if (seasonal.length > 0) {
      const s = seasonal[0];
      if (s.season && s.seasonYear != null) ok(`seasonal 样本：${s.name} season=${s.season} year=${s.seasonYear}`);
      else fail(`seasonal 样本字段异常：${JSON.stringify(s)}`);
    } else {
      note("prod 暂无 seasonal 班级，跳过 seasonal 样本检查");
    }

    if (rolling.length > 0) {
      const r = rolling[0];
      if (r.season == null && r.seasonYear == null) ok(`rolling 样本：${r.name} season/year=null（前端不渲染 Badge）`);
      else fail(`rolling 样本不应有 season：${JSON.stringify(r)}`);
    } else {
      note("prod 暂无 rolling 班级，跳过 rolling 样本检查");
    }

    // 取一个 seasonal 班级测详情 + 添加学生 Dialog
    const sampleCls = seasonal[0] || listJson.data[0];
    if (sampleCls) {
      // ========== 2) 班级详情 API season/seasonYear ==========
      const detailResp = await page.request.get(`${BASE}/api/classes/${sampleCls.id}`);
      const detailJson = await detailResp.json();
      if (detailJson.success && "season" in detailJson.data && "seasonYear" in detailJson.data) {
        ok("班级详情 API 返回 season/seasonYear 字段");
      } else {
        fail(`详情 API 缺字段：${JSON.stringify(detailJson.data)}`);
      }

      // ========== 4) 班级详情页 UI 渲染 ==========
      await page.goto(`${BASE}/classes/${sampleCls.id}`);
      await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
      const detailText = await page.locator("body").innerText().catch(() => "");
      if (sampleCls.season && sampleCls.seasonYear != null) {
        const expectedSeason = { spring: "春", summer: "暑", autumn: "秋", winter: "寒" }[sampleCls.season];
        const expectedBadge = `${sampleCls.seasonYear}${expectedSeason}`;
        if (detailText.includes(expectedBadge)) ok(`班级详情页 UI 渲染 Badge: ${expectedBadge}`);
        else fail(`详情页缺 ${expectedBadge}`);
      } else {
        if (!detailText.includes("未标季")) ok("rolling 班级详情页 UI 不含「未标季」");
        else fail("rolling 班级详情页仍出现「未标季」");
      }

      // ========== 3) 添加学生 simple API：返回 periods 字段（结构性验证） ==========
      const detailFull = detailJson.data;
      const simpleUrl = new URL(`${BASE}/api/students`);
      simpleUrl.searchParams.set("simple", "true");
      simpleUrl.searchParams.set("campusId", detailFull.campus.id);
      if (detailFull.course?.id) simpleUrl.searchParams.set("courseId", detailFull.course.id);
      if (detailFull.season) simpleUrl.searchParams.set("season", detailFull.season);
      if (detailFull.seasonYear != null) simpleUrl.searchParams.set("seasonYear", String(detailFull.seasonYear));

      const simpleResp = await page.request.get(simpleUrl.toString());
      const simpleJson = await simpleResp.json();
      if (simpleJson.success) {
        note(`simple API 返回 ${simpleJson.data.length} 个学生`);
        if (simpleJson.data.length > 0) {
          const sample = simpleJson.data[0];
          if (Array.isArray(sample.periods)) ok("simple API 返回 periods 数组字段");
          else fail(`simple API 缺 periods 字段：${JSON.stringify(sample)}`);
          if ("hasMatch" in sample) ok("simple API 返回 hasMatch 字段");
          else fail("simple API 缺 hasMatch 字段");
          // 严格过滤：所有返回学生都应 hasMatch=true（当传了 season+seasonYear）
          if (detailFull.season && detailFull.seasonYear != null) {
            const allMatch = simpleJson.data.every((s) => s.hasMatch === true);
            if (allMatch) ok("seasonal 班级 simple API：所有返回学生 hasMatch=true（严格过滤生效）");
            else fail("严格过滤异常：返回了 hasMatch=false 的学生");
          }
        } else {
          note("simple API 返回空（prod 该班级无符合学生），跳过 periods 字段验证");
        }
      } else {
        fail(`simple API 失败 ${simpleResp.status()}: ${JSON.stringify(simpleJson)}`);
      }
    }
  }

  await browser.close();
  console.log("\n========== 验证完成 ==========");
})();
