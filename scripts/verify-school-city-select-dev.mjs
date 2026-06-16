#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证（dev）：学校选择支持跨城市（默认校区城市，可切邻市）
//
// 背景：珠海印象城旗舰校区地处珠海/中山交界，有中山坦洲学校学生来读。
// 改动为纯前端：useDictSearch 下沉城市状态 + 两处弹窗加城市下拉（默认校区城市，可切中山）。
//
// 验证维度：
//   A. API 数据底座（改动依赖、未改）：城市列表 / 跨城检索 / 城市隔离 / 区划随城市 / 跨城启用 round-trip
//   B. UI 接线（本次改动核心）：学生新增弹窗 → 学校字典面板默认珠海 → 可切中山 → 检索坦洲出结果

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = adminPass();

// 印象城旗舰校区（珠海）— dev 实测 id
const CAMPUS_ID = "cmqdn99x00002xrywsqoyltem";
const CAMPUS_NAME = "印象城旗舰校区";

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };
const note = (m) => console.log(`ℹ️  ${m}`);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();

  // ===== 登录 =====
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.goto(`${BASE}/students`);
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const sessionCheck = await page.evaluate(async () => (await fetch("/api/campuses?simple=true")).status);
  if (sessionCheck !== 200) { fail(`session 未就绪：${sessionCheck}`); await browser.close(); return; }
  ok(`登录 ${ADMIN_USER} 成功`);

  // ========================================================================
  // A. API 数据底座
  // ========================================================================

  // A1. 城市列表含珠海+中山
  const cities = await page.evaluate(async () => {
    const r = await fetch("/api/school-dicts?cities=true"); const j = await r.json();
    return j.success ? j.data : null;
  });
  if (Array.isArray(cities) && cities.includes("珠海") && cities.includes("中山")) {
    ok(`A1 城市列表含珠海+中山（共 ${cities.length} 城市：${cities.join("/")}）`);
  } else fail(`A1 城市列表异常：${JSON.stringify(cities)}`);

  // A2. 跨城检索：city=中山 keyword=坦洲 出结果
  const zsTan = await page.evaluate(async () => {
    const r = await fetch("/api/school-dicts?city=中山&keyword=坦洲&pageSize=50"); const j = await r.json();
    return j.success ? { total: j.meta?.total ?? 0, data: j.data } : null;
  });
  const zsSchoolId = zsTan?.data?.[0]?.id;
  if (zsTan && zsTan.total > 0 && zsTan.data.every((d) => d.name.includes("坦洲") || d.district.includes("坦洲"))) {
    ok(`A2 跨城检索中山坦洲命中 ${zsTan.total} 条（如「${zsTan.data[0].name}」）`);
  } else fail(`A2 跨城检索异常：${JSON.stringify(zsTan)}`);

  // A3. 城市隔离：珠海检索不返回中山坦洲那条
  const zhTan = await page.evaluate(async () => {
    const r = await fetch("/api/school-dicts?city=珠海&keyword=坦洲&pageSize=50"); const j = await r.json();
    return j.success ? j.data.map((d) => d.id) : null;
  });
  if (Array.isArray(zhTan) && zsSchoolId && !zhTan.includes(zsSchoolId)) {
    ok(`A3 城市隔离正确：珠海检索「坦洲」不含中山那条（珠海命中 ${zhTan.length} 条）`);
  } else fail(`A3 城市隔离异常：珠海命中=${JSON.stringify(zhTan)} 中山id=${zsSchoolId}`);

  // A4. 区划随城市：districts=中山 含坦洲镇
  const zsDistricts = await page.evaluate(async () => {
    const r = await fetch("/api/school-dicts?districts=中山"); const j = await r.json();
    return j.success ? j.data : null;
  });
  if (Array.isArray(zsDistricts) && zsDistricts.some((d) => d.includes("坦洲"))) {
    ok(`A4 区划随城市：中山区划含坦洲镇（共 ${zsDistricts.length} 区划）`);
  } else fail(`A4 中山区划异常：${JSON.stringify(zsDistricts)}`);

  // A5. 跨城启用 round-trip：把中山坦洲校启用到珠海校区 → 校验 → 清理
  if (zsSchoolId) {
    const enableRes = await page.evaluate(async ({ schoolDictId, campusId }) => {
      const r = await fetch("/api/campus-schools", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolDictId, campusId }),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, { schoolDictId: zsSchoolId, campusId: CAMPUS_ID });

    if (enableRes.body?.success && enableRes.body.data?.id) {
      const csId = enableRes.body.data.id;
      // 校验已出现在该校区启用列表
      const inList = await page.evaluate(async ({ campusId, csId }) => {
        const r = await fetch(`/api/campus-schools?campusId=${campusId}&simple=true`); const j = await r.json();
        return j.success ? j.data.some((s) => s.id === csId) : false;
      }, { campusId: CAMPUS_ID, csId });
      // 清理：删除刚启用的关系（不污染数据）
      await page.evaluate(async (id) => { await fetch(`/api/campus-schools?id=${id}`, { method: "DELETE" }); }, csId);
      if (inList) ok(`A5 跨城启用 round-trip：中山校已启用到珠海「${CAMPUS_NAME}」并出现在列表，已清理`);
      else fail(`A5 启用成功但未出现在校区列表`);
    } else if ((enableRes.body?.error?.message ?? "").includes("已在此校区启用")) {
      ok(`A5 跨城启用：该中山校已先在珠海校区启用（约束证明跨城关系合法），跳过清理`);
    } else {
      fail(`A5 跨城启用失败：${JSON.stringify(enableRes)}`);
    }
  } else fail("A5 跳过：无中山学校 id");

  // ========================================================================
  // B. UI 接线（本次改动核心）
  // ========================================================================

  // 固定校区到印象城旗舰校区（珠海），保证默认城市确定
  await page.evaluate(({ id, name }) => {
    localStorage.setItem("ems-campus", JSON.stringify({ state: { campusId: id, campusName: name, campusList: [] }, version: 0 }));
  }, { id: CAMPUS_ID, name: CAMPUS_NAME });
  await page.reload();
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

  // 打开「新增学生」弹窗
  await page.getByRole("button", { name: "新增学生" }).first().click();
  await page.getByRole("dialog").waitFor({ timeout: 8000 });
  // 打开学校选择器（占位文案「请选择学校」）
  await page.getByText("请选择学校", { exact: true }).click();
  // 进入字典搜索面板
  await page.getByText("从字典搜索并启用学校", { exact: true }).click();

  // B1. 默认城市 = 校区城市（珠海）—— 由 dict.city 驱动的搜索框 placeholder 佐证
  const kwInput = page.getByPlaceholder(/搜索学校/);
  await kwInput.waitFor({ timeout: 5000 });
  const ph0 = await kwInput.getAttribute("placeholder");
  if (ph0 && ph0.includes("珠海")) ok(`B1 字典面板默认城市=珠海（placeholder：「${ph0}」）`);
  else fail(`B1 默认城市非珠海：placeholder=「${ph0}」`);

  // B2. 城市下拉存在且含中山选项（城市列表异步加载，先等中山 option 挂载再断言）
  const citySelect = page.locator('select').filter({ has: page.locator('option[value="珠海"]') }).first();
  await citySelect.locator('option[value="中山"]').waitFor({ state: "attached", timeout: 6000 }).catch(() => {});
  const hasZs = await citySelect.locator('option[value="中山"]').count();
  const optCount = await citySelect.locator('option').count();
  const curCity = await citySelect.inputValue().catch(() => "");
  if (hasZs > 0 && curCity === "珠海") ok(`B2 城市下拉存在，默认选中珠海，含中山选项（共 ${optCount} 个城市选项）`);
  else fail(`B2 城市下拉异常：含中山=${hasZs} 当前值=${curCity} 选项数=${optCount}`);

  // B3. 切换到中山 → placeholder 随之变中山（证明 setCity 生效）
  await citySelect.selectOption("中山");
  const ph1 = await page.getByPlaceholder(/搜索学校/).getAttribute("placeholder");
  if (ph1 && ph1.includes("中山")) ok(`B3 切换城市生效（placeholder：「${ph1}」）`);
  else fail(`B3 切换城市后 placeholder 未变：「${ph1}」`);

  // B4. 在中山下检索坦洲 → 面板出现坦洲结果
  await page.getByPlaceholder(/搜索学校/).fill("坦洲");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  const tanCount = await page.getByText(/坦洲/).count();
  if (tanCount > 0) ok(`B4 中山下检索「坦洲」出结果（页面命中坦洲文本 ${tanCount} 处）`);
  else fail(`B4 中山检索坦洲无结果`);

  await browser.close();
  console.log(process.exitCode ? "\n❌ 存在失败项" : "\n✅ 全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
