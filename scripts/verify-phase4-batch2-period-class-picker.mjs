import { adminPass } from "./lib/test-creds.mjs";
// Phase 4 批次 2 验证：订单期选班 API
// 流程：
//   1) 建课程/SKU/学生/订单（4 期）
//   2) 建班级 A（春/2026）
//   3) PATCH 第 1 期 classId=A → 成功；GET 订单详情验证
//   4) 建班级 B（夏/2026），尝试给第 1 期 PATCH classId=B（季节不匹配？验证 courseId 匹配通过，期的 season 仍为 spring；后端只校验 courseId 所以允许）
//   5) 清除第 1 期 classId=null 再回滚

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p4b2_${Date.now().toString(36)}`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const log = (msg) => console.log(msg);

  await page.goto(`${BASE}/login`);
  await page.fill('input[type="text"], input[name="username"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  log(`✅ 登录完成`);

  async function api(path, init) {
    return page.evaluate(async ([p, i]) => {
      const r = await fetch(p, {
        ...(i ?? {}),
        headers: { "Content-Type": "application/json", ...((i?.headers) ?? {}) },
      });
      const t = await r.text();
      try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
    }, [path, init]);
  }

  const catId = (await api("/api/categories")).body?.data?.[0]?.id;
  const courseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `P4B2课程-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const tbId = (await api("/api/goods", { method: "POST", body: JSON.stringify({ name: `P4B2教材-${TAG}`, categoryType: "material", price: 10000, status: 1 }) })).body.data.id;
  const sku = (await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `P4B2-${TAG}`, price: 120000,
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
      ],
    }),
  })).body.data;

  const campusId = (await api("/api/campuses?simple=true")).body.data[0].id;
  const stu = await api("/api/students", { method: "POST", body: JSON.stringify({ name: `P4B2生-${TAG}`, gender: 1, mobile: "13800" + String(Date.now()).slice(-6), campusId }) });
  const studentId = stu.body.data.id;

  const order = await api("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId, campusId,
      items: [{
        skuId: sku.id, quantity: 1, periods: [
          { seqNo: 1, season: "spring", seasonYear: 2026, classId: null },
          { seqNo: 2, season: "summer", seasonYear: 2026, classId: null },
          { seqNo: 3, season: "autumn", seasonYear: 2026, classId: null },
          { seqNo: 4, season: "winter", seasonYear: 2026, classId: null },
        ],
      }],
    }),
  });
  const orderId = order.body.data.id;

  const clsA = (await api("/api/classes", { method: "POST", body: JSON.stringify({ name: `P4B2班A-${TAG}`, campusId, courseId, maxStudent: 10 }) })).body.data;
  const otherCourseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `P4B2其他课-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const clsOther = (await api("/api/classes", { method: "POST", body: JSON.stringify({ name: `P4B2班其他-${TAG}`, campusId, courseId: otherCourseId, maxStudent: 10 }) })).body.data;

  // 查第 1 期 id
  let detail = await api(`/api/orders/${orderId}`);
  const period1 = detail.body.data.items[0].periods[0];
  log(`  第 1 期 id=${period1.id} classId=${period1.class?.id}`);

  // ===== A) PATCH classId = clsA =====
  log("\n--- A) 正常排班 ---");
  const patchA = await api(`/api/order-item-periods/${period1.id}`, {
    method: "PATCH",
    body: JSON.stringify({ classId: clsA.id }),
  });
  log(`  PATCH: ${JSON.stringify(patchA.body).slice(0, 120)}`);
  if (!patchA.body?.success) failures.push(`A1. PATCH 失败: ${JSON.stringify(patchA.body)}`);

  detail = await api(`/api/orders/${orderId}`);
  const p1a = detail.body.data.items[0].periods[0];
  if (p1a.class?.id !== clsA.id) failures.push(`A2. class 应为 ${clsA.id}，实际 ${p1a.class?.id}`);
  if (!failures.some(f => f.startsWith("A"))) log(`✅ A) 第 1 期已排 ${p1a.class.no}·${p1a.class.name}`);

  // ===== B) 课程不匹配应被拒 =====
  log("\n--- B) 跨课程班级应被拒 ---");
  const patchB = await api(`/api/order-item-periods/${period1.id}`, {
    method: "PATCH",
    body: JSON.stringify({ classId: clsOther.id }),
  });
  if (patchB.body?.success) {
    failures.push(`B1. 跨课程班级竟然通过校验: ${JSON.stringify(patchB.body)}`);
  } else {
    log(`✅ B) 跨课程班级被拒: ${patchB.body?.error?.message}`);
  }

  // ===== C) 清空（暂不排班） =====
  log("\n--- C) 清空 classId ---");
  const patchC = await api(`/api/order-item-periods/${period1.id}`, {
    method: "PATCH",
    body: JSON.stringify({ classId: null }),
  });
  if (!patchC.body?.success) failures.push(`C1. 清空失败: ${JSON.stringify(patchC.body)}`);
  detail = await api(`/api/orders/${orderId}`);
  const p1c = detail.body.data.items[0].periods[0];
  if (p1c.class !== null) failures.push(`C2. class 应 null，实际 ${JSON.stringify(p1c.class)}`);
  if (!failures.some(f => f.startsWith("C"))) log("✅ C) 清空成功");

  // ===== 清理 =====
  log("\n--- 清理 ---");
  await api(`/api/orders/${orderId}`, { method: "DELETE" });
  await api(`/api/classes/${clsA.id}`, { method: "DELETE" });
  await api(`/api/classes/${clsOther.id}`, { method: "DELETE" });
  await api(`/api/courses/${otherCourseId}`, { method: "DELETE" });
  await api(`/api/skus/${sku.id}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });
  await api(`/api/goods?id=${tbId}`, { method: "DELETE" });
  await api(`/api/students/${studentId}`, { method: "DELETE" });

  log("\n========== 结果 ==========");
  if (failures.length === 0) {
    log("🎉 Phase 4 批次 2 全部断言通过");
    process.exitCode = 0;
  } else {
    log(`❌ ${failures.length} 条失败:`);
    for (const f of failures) log(`  - ${f}`);
    process.exitCode = 1;
  }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
