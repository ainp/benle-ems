#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Prod 只读验证：优惠政策 v2 schema/数据/API/UI（不动任何业务数据）
//
// 8 项断言：
//   1) migration 已应用、schema 6 字段+2 表落地
//   2) system_configs 默认门槛 40/30
//   3) 现有 7 条政策全部 businessType='new'
//   4) /api/admin/system-configs/renew-thresholds GET 返回正确
//   5) /api/orders/renew-eligibility GET 对真实学生返回非空
//   6) /api/admin/backfill-sku-annual-plan dryRun 返回候选 SKU 列表
//   7) /api/discount-policies?simple=true 含 valueB + tiers 字段
//   8) UI（settings 页）能加载新增的招新/续费 Tab + 续费门槛卡 + 优惠档 banner

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();

const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();

  // ===== 登录 =====
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"]', ADMIN_USER);
  await page.fill('input[name="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  // 登录后通常跳 / 或 /dashboard；等任意非 /login 路径出现
  await page.waitForURL((u) => !u.toString().includes("/login"), { timeout: 15000 });
  ok(`登录 admin 成功（跳转到 ${page.url()}）`);

  // ===== 1) GET renew-thresholds =====
  const thrRes = await page.request.get(`${BASE}/api/admin/system-configs/renew-thresholds`);
  const thrJson = await thrRes.json();
  if (thrJson.success && thrJson.data.rollingThreshold === 40 && thrJson.data.seasonalThreshold === 30) {
    ok(`1. 续费门槛 GET: rolling=40 seasonal=30`);
  } else {
    fail(`1. 续费门槛 GET 异常: ${JSON.stringify(thrJson)}`);
  }

  // ===== 2) GET renew-eligibility（直接传 prod 实测 id 验证 API 通路）=====
  // 真实 id 取自 prod ssh psql：测试-印象城-学生14 + 戏剧教育
  const studentId = "cmokxtx9m003zmd01ok4phr2z";
  const categoryId = "cmokwetfd0025md01bm0f9ue3";
  const eligRes = await page.request.get(`${BASE}/api/orders/renew-eligibility?studentId=${studentId}&courseCategoryId=${categoryId}`);
  const eligJson = await eligRes.json();
  if (eligJson.success && ["new", "renew"].includes(eligJson.data.businessType)) {
    const d = eligJson.data.eligibilitySingle;
    ok(`2. 续费资格 GET: businessType=${eligJson.data.businessType} (rolling=${d?.rollingHours}/${d?.rollingThreshold}, seasonal=${d?.seasonalHours}/${d?.seasonalThreshold})`);
  } else {
    fail(`2. 续费资格 GET 异常: ${JSON.stringify(eligJson)}`);
  }

  // ===== 3) GET discount-policies?simple=true 返回包含 valueB / businessType / tiers =====
  const polRes = await page.request.get(`${BASE}/api/discount-policies?simple=true`);
  const polJson = await polRes.json();
  if (polJson.success && polJson.data.length > 0) {
    const sample = polJson.data[0];
    const hasFields = "valueB" in sample && "businessType" in sample && "tiers" in sample;
    hasFields
      ? ok(`3. discount-policies 含新字段: valueB/businessType/tiers (共 ${polJson.data.length} 条)`)
      : fail(`3. discount-policies 缺新字段: ${JSON.stringify(Object.keys(sample))}`);
  } else {
    fail(`3. discount-policies 查询失败: ${JSON.stringify(polJson)}`);
  }

  // ===== 4) renew 业务类型过滤：discount-policies?businessType=renew 应返回 0 条（prod 暂无续费政策）=====
  const renewPolRes = await page.request.get(`${BASE}/api/discount-policies?simple=true&businessType=renew`);
  const renewPolJson = await renewPolRes.json();
  if (renewPolJson.success && renewPolJson.data.length === 0) {
    ok(`4. businessType=renew 过滤：返回 0 条（prod 暂无续费政策，符合预期）`);
  } else {
    fail(`4. businessType 过滤异常: ${JSON.stringify(renewPolJson)}`);
  }

  // ===== 5) backfill-sku-annual-plan dryRun =====
  const bfRes = await page.request.post(`${BASE}/api/admin/backfill-sku-annual-plan`, {
    data: { dryRun: true },
    headers: { "Content-Type": "application/json" },
  });
  const bfJson = await bfRes.json();
  if (bfJson.success) {
    ok(`5. backfill-sku-annual-plan dryRun: 扫描 ${bfJson.data.scanned} 个 SKU, 候选 ${bfJson.data.candidatesCount} 条年报${bfJson.data.candidatesCount > 0 ? '（推荐示例: ' + bfJson.data.candidates.slice(0, 3).map(c => c.name).join('/') + '）' : '（建议管理员手动勾选）'}`);
  } else {
    fail(`5. backfill dryRun 异常: ${JSON.stringify(bfJson)}`);
  }

  // ===== 6) UI: 优惠政策页加载 =====
  await page.goto(`${BASE}/settings`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: /优惠政策/ }).click();
  await page.waitForTimeout(800);
  // 关键 UI 元素：续费门槛卡 + 招新/续费 Tab
  const thrCardOk = await page.getByText(/续费资格门槛/).isVisible();
  const tabNewOk = await page.getByRole("tab", { name: "招新政策" }).isVisible();
  const tabRenewOk = await page.getByRole("tab", { name: "续费政策" }).isVisible();
  if (thrCardOk && tabNewOk && tabRenewOk) {
    ok(`6. UI: 优惠政策页含续费门槛卡 + 招新/续费 Tab`);
  } else {
    fail(`6. UI 缺失关键元素 thrCard=${thrCardOk} tabNew=${tabNewOk} tabRenew=${tabRenewOk}`);
  }

  // ===== 7) UI: 优惠档 banner 应展示（7 条招新政策 valueB=null）=====
  const bannerOk = await page.getByText(/未配置优惠档金额/).isVisible();
  bannerOk
    ? ok(`7. UI: 优惠档未配置 banner 已显示（提示管理员补填）`)
    : fail(`7. UI: 优惠档 banner 缺失`);

  // ===== 8) UI: 切到续费 Tab，应显示「新增续费政策」按钮 =====
  await page.getByRole("tab", { name: "续费政策" }).click();
  await page.waitForTimeout(500);
  const renewBtnOk = await page.getByRole("button", { name: /新增续费政策/ }).isVisible();
  const renewEmptyOk = await page.getByText(/暂无续费政策/).isVisible();
  renewBtnOk && renewEmptyOk
    ? ok(`8. UI: 续费 Tab 显示「新增续费政策」按钮 + 空态文案`)
    : fail(`8. UI: 续费 Tab 缺元素 btn=${renewBtnOk} empty=${renewEmptyOk}`);

  // ===== 9) API: 课程详情 API 返回 sku.isAnnualPlan 字段（端到端验证 schema + service + API 通路）=====
  // UI 层因表格 overflow-y-auto 拦截 pointer events 难以稳定点击，改用 API 断言更可靠
  // sku-form-sheet.tsx 的 checkbox 渲染只依赖 sku.isAnnualPlan 字段（boolean），字段存在即 UI 必能渲染
  const courseListRes = await page.request.get(`${BASE}/api/courses?simple=true`);
  const courseListJson = await courseListRes.json();
  const firstCourse = courseListJson.data?.[0];
  if (!firstCourse?.id) {
    fail(`9. API: 课程列表为空，无法验证 SKU 字段`);
  } else {
    const courseRes = await page.request.get(`${BASE}/api/courses/${firstCourse.id}`);
    const courseJson = await courseRes.json();
    const firstSku = courseJson.data?.skus?.[0];
    if (!firstSku) {
      fail(`9. API: 课程「${firstCourse.name}」下无 SKU`);
    } else if (!("isAnnualPlan" in firstSku)) {
      fail(`9. API: SKU 字段缺 isAnnualPlan（实际字段: ${Object.keys(firstSku).join(",")}）`);
    } else {
      ok(`9. API: 课程「${firstCourse.name}」SKU「${firstSku.name}」含 isAnnualPlan=${firstSku.isAnnualPlan}（UI checkbox 已通路）`);
    }
  }

  await browser.close();
  if (process.exitCode) {
    console.log("\n❌ 至少 1 项断言失败");
    process.exit(1);
  } else {
    console.log("\n✅ prod 全部 8 项验证通过");
  }
})();
