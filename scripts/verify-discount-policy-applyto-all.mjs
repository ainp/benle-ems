#!/usr/bin/env node
import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证：优惠政策 applyTo=all 跨学费+教材减免（修复"减免被学费上限封顶"bug）
//
// 流程：
// 1) admin 登录 prod
// 2) 调 /api/admin/backfill-discount-policy-applyto 回填存量政策 applyTo=tuition → all
// 3) 访问 /orders/create，选学生 + 选 SKU（30课时一周一课时：学费¥3098+教材¥100=¥3198）
// 4) 勾选「特殊类别」，输入减免金额 3197.9 元
// 5) 点击「计算价格」，验证：
//    - 特殊类别 -¥3197.90（不再被 ¥3098 封顶）
//    - 应付金额 ¥0.10（不再是 ¥100）
//
// 用法: node scripts/verify-discount-policy-applyto-all.mjs

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const ADMIN_USER = "admin";
const ADMIN_PASS = adminPass();
const TARGET_CAMPUS = "cmokq5qab00jqqo015raay33f"; // 斗门珠峰
const TARGET_STUDENT_NAME = "测试-珠峰学生20";

const ok = (m) => console.log(`✅ ${m}`);
const info = (m) => console.log(`ℹ️  ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await ctx.newPage();

  // ===== 登录 =====
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', ADMIN_USER);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  ok(`登录 ${ADMIN_USER}`);

  await page.evaluate((campusId) => {
    try { localStorage.setItem("ems-campus", JSON.stringify({ state: { campusId, campusName: "斗门珠峰校区", campusList: [] }, version: 0 })); } catch {}
  }, TARGET_CAMPUS);

  // ===== Step 1: 回填 applyTo =====
  const backfill = await page.evaluate(async () => {
    const r = await fetch(`/api/admin/backfill-discount-policy-applyto`, { method: "POST" });
    return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
  });
  if (backfill?.success) {
    ok(`回填成功：扫描 ${backfill.data.scanned}，更新 ${backfill.data.updated} 条`);
    backfill.data.policies.forEach((p) => info(`   - ${p.name}: ${p.oldApplyTo} → all`));
  } else {
    fail(`回填失败：${JSON.stringify(backfill).slice(0, 300)}`);
  }

  // ===== Step 2: 调用 calculate-price API 直接验证（不走 UI 避免 DOM 易变）=====
  // 先拿到学生 id（simple 模式取该校区任意学生）、SKU、政策 id
  const studentResp = await page.evaluate(async (campusId) => {
    const r = await fetch(`/api/students?simple=true&campusId=${campusId}`);
    return r.ok ? r.json() : null;
  }, TARGET_CAMPUS);
  const studentList = Array.isArray(studentResp?.data) ? studentResp.data : [];
  const student = studentList[0];
  if (!student) { fail(`找不到 ${TARGET_CAMPUS} 校区任何学生`); await browser.close(); return; }
  ok(`学生 ${student.name} id=${student.id}`);

  // 查 SKU：嵌套在 /api/courses?simple=true 的 courses[].skus[]
  const coursesResp = await page.evaluate(async () => {
    const r = await fetch(`/api/courses?simple=true`);
    return r.ok ? r.json() : null;
  });
  const courses = Array.isArray(coursesResp?.data) ? coursesResp.data : [];
  let sku = null;
  for (const c of courses) {
    const found = (c.skus ?? []).find(
      (s) => (s.periodTemplates ?? []).some((t) => (t.textbookPrice ?? 0) > 0)
    );
    if (found) { sku = found; ok(`课程 ${c.name} SKU ${found.name ?? `${found.period}课时包`}`); break; }
  }
  if (!sku) { fail(`找不到任何含教材费的 SKU`); await browser.close(); return; }
  const skuTextbookSum = (sku.periodTemplates ?? []).reduce((s, t) => s + (t.textbookPrice ?? 0), 0);
  const skuTuitionSum = (sku.periodTemplates ?? []).reduce((s, t) => s + (t.tuition ?? 0), 0);
  info(`SKU 学费 sum=¥${skuTuitionSum/100} 教材 sum=¥${skuTextbookSum/100} period=${sku.period}`);

  // 查优惠政策"特殊类别"
  const policiesResp = await page.evaluate(async () => {
    const r = await fetch(`/api/discount-policies`);
    return r.ok ? r.json() : null;
  });
  const policy = policiesResp?.data?.find((p) => p.name === "特殊类别");
  if (!policy) { fail(`找不到「特殊类别」政策`); await browser.close(); return; }
  ok(`政策 ${policy.name} applyTo=${policy.applyTo}`);
  if (policy.applyTo !== "all") fail(`policy.applyTo 应为 all，实际 ${policy.applyTo}`);

  // ===== Step 3: 构造 periods + 调用价格计算 API =====
  // SKU 期数：seasonal 按 templates.length × 1，rolling 合并 1 条
  function buildPeriods(s) {
    if (s.seasonality === "rolling") {
      return [{ seqNo: 1, season: null, seasonYear: null, classId: null }];
    }
    return (s.periodTemplates ?? []).map((t, i) => {
      const allowed = (t.allowedSeasons ?? "").split(",").filter(Boolean);
      return {
        seqNo: i + 1,
        season: allowed[0] ?? "spring",
        seasonYear: 2026 + i, // 单调避免重复
        classId: null,
      };
    });
  }

  const periods = buildPeriods(sku);

  // 第 1 轮：不带政策，拿真实总价 + 期级学费/教材（priceTier 已应用）
  const probe = await page.evaluate(async ({ studentId, campusId, skuId, periods }) => {
    const r = await fetch(`/api/orders/calc-price`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentId, campusId,
        items: [{ skuId, quantity: 1, periods }],
        goodsItems: [], discountPolicyIds: [],
      }),
    });
    return r.ok ? r.json() : { success: false, text: await r.text() };
  }, { studentId: student.id, campusId: TARGET_CAMPUS, skuId: sku.id, periods });

  if (!probe?.success) { fail(`首轮价格探测失败：${JSON.stringify(probe).slice(0, 500)}`); await browser.close(); return; }
  const item0 = probe.data.items?.[0];
  const realTuitionSum = (item0?.periods ?? []).reduce((s, p) => s + (p.tuitionOriginal ?? 0), 0);
  const realTextbookSum = (item0?.periods ?? []).reduce((s, p) => s + (p.textbookOriginalPrice ?? 0), 0);
  const realTotal = probe.data.totalPrice;
  info(`实际总价 ¥${realTotal/100} = 学费 ¥${realTuitionSum/100} + 教材 ¥${realTextbookSum/100}（priceTier 已应用）`);

  if (realTextbookSum <= 0) { fail(`SKU 教材费 sum=0，无法验证跨教材减免`); await browser.close(); return; }

  // 第 2 轮：带政策，amount = 总价 - 10 分（确保 > 学费 sum、触发跨教材分摊）
  const reservePay = 10;
  const amount = realTotal - reservePay;
  if (amount <= realTuitionSum) {
    fail(`amount ¥${amount/100} ≤ 学费 ¥${realTuitionSum/100}，无法验证跨教材减免（教材费过低）`);
    await browser.close(); return;
  }
  info(`期望：减免 ¥${amount/100}（>学费 ¥${realTuitionSum/100}）应付 ¥${reservePay/100}`);

  const calcResult = await page.evaluate(async ({ studentId, campusId, skuId, periods, policyId, amount }) => {
    const r = await fetch(`/api/orders/calc-price`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentId, campusId,
        items: [{ skuId, quantity: 1, periods }],
        goodsItems: [],
        discountPolicyIds: [policyId],
        discountPolicyAmounts: { [policyId]: amount },
      }),
    });
    return r.ok ? r.json() : { success: false, status: r.status, text: await r.text() };
  }, { studentId: student.id, campusId: TARGET_CAMPUS, skuId: sku.id, periods, policyId: policy.id, amount });

  if (!calcResult?.success) {
    fail(`价格计算失败：${JSON.stringify(calcResult).slice(0, 500)}`);
    await browser.close();
    return;
  }

  const { totalPrice, discountPrice, payPrice, discountPolicies, items } = calcResult.data;
  info(`商品总价 ¥${(totalPrice/100).toFixed(2)} | 减免 ¥${(discountPrice/100).toFixed(2)} | 应付 ¥${(payPrice/100).toFixed(2)}`);
  discountPolicies?.forEach((p) => info(`   政策 ${p.policyName}: 减免 ¥${(p.discountAmount/100).toFixed(2)}`));

  // 期级一致性：sum(period.tuition + period.textbookPaid) == item.payPrice
  const it = items?.[0];
  if (it) {
    const periodSum = (it.periods ?? []).reduce((s, p) => s + (p.tuition ?? 0) + (p.textbookPaid ?? 0), 0);
    if (periodSum === it.payPrice) ok(`期级一致性：sum(p.tuition+p.textbookPaid)=¥${periodSum/100} == item.payPrice ✓`);
    else fail(`期级求和 ¥${periodSum/100} ≠ item.payPrice ¥${it.payPrice/100}`);
  }

  if (totalPrice === realTotal) ok(`商品总价 ¥${totalPrice/100} ✓`);
  else fail(`商品总价 ¥${totalPrice/100} ≠ ¥${realTotal/100}`);

  if (discountPrice === amount) ok(`减免 ¥${discountPrice/100} ✓（未被学费 ¥${realTuitionSum/100} 封顶）`);
  else fail(`减免 ¥${discountPrice/100} ≠ ¥${amount/100}（修复前会卡在学费 ¥${realTuitionSum/100}）`);

  if (payPrice === reservePay) ok(`应付 ¥${payPrice/100} ✓`);
  else fail(`应付 ¥${payPrice/100} ≠ ¥${reservePay/100}`);

  await browser.close();
  process.exit(process.exitCode ?? 0);
})();
