import { adminPass } from "./lib/test-creds.mjs";
// Phase 4 批次 1 验证：考勤扣课时 → OrderItemPeriod 按期消耗 + 首次消耗确认教材
// 流程：
//   0) 建教材 / 课程 / 4 期 SKU
//   1) 建学生 + 下订单（生成 ClassHour + 4 期 OrderItemPeriod）
//   2) 建班级（season=spring/2026，绑定 courseId）
//   3) 学员入班
//   4) 排课 1 次
//   5) batchAttendance 到课 → 应扣 1 课时 → 第 1 期 consumedHours=1，textbookRecognized=true
//   6) 修改考勤为请假 → 回滚 → 第 1 期 consumedHours=0（教材状态保留）

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p4b1_${Date.now().toString(36)}`;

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

  // ===== 0) 基础数据 =====
  const catId = (await api("/api/categories")).body?.data?.[0]?.id;
  const courseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `P4B1课程-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const tbId = (await api("/api/goods", { method: "POST", body: JSON.stringify({ name: `P4B1教材-${TAG}`, categoryType: "material", price: 10000, status: 1 }) })).body.data.id;
  const sku = (await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `P4B1年报-${TAG}`, price: 120000,
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
      ],
    }),
  })).body.data;

  const campusId = (await api("/api/campuses?simple=true")).body.data[0].id;
  const scRes = await api("/api/students", {
    method: "POST",
    body: JSON.stringify({ name: `P4B1生-${TAG}`, gender: 1, mobile: "13800" + String(Date.now()).slice(-6), campusId }),
  });
  if (!scRes.body?.success) throw new Error(`建学生失败: ${JSON.stringify(scRes.body)}`);
  const studentId = scRes.body.data.id;
  log(`  学生=${studentId} 课程=${courseId} SKU=${sku.id}`);

  // ===== 1) 订单 =====
  const orderRes = await api("/api/orders", {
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
  const orderId = orderRes.body?.data?.id;
  if (!orderId) throw new Error(`建订单失败: ${JSON.stringify(orderRes.body)}`);
  log(`  订单 id=${orderId}`);

  // ===== 2) 建班级 =====
  const cls = await api("/api/classes", {
    method: "POST",
    body: JSON.stringify({
      name: `P4B1班-${TAG}`,
      campusId, courseId,
      deduct: 1, teacherDeduct: 1,
      maxStudent: 10,
    }),
  });
  const classId = cls.body?.data?.id;
  if (!classId) throw new Error(`建班级失败: ${JSON.stringify(cls.body)}`);
  log(`  班级 id=${classId}`);

  // ===== 3) 入班 =====
  const enrollRes = await api(`/api/classes/${classId}/students`, {
    method: "POST",
    body: JSON.stringify({ studentIds: [studentId] }),
  });
  log(`  入班: ${JSON.stringify(enrollRes.body).slice(0, 120)}`);
  if (!enrollRes.body?.success) failures.push(`入班失败: ${JSON.stringify(enrollRes.body)}`);

  // ===== 4) 排课 =====
  const today = new Date();
  const dateStr = today.toISOString().slice(0, 10);
  const sch = await api("/api/schedules", {
    method: "POST",
    body: JSON.stringify({
      classId, campusId,
      scheduleDate: dateStr,
      startTime: "10:00", endTime: "11:00",
      deduct: 1,
    }),
  });
  const scheduleId = sch.body?.data?.id;
  if (!scheduleId) {
    log(`  排课返回: ${JSON.stringify(sch.body).slice(0, 300)}`);
    throw new Error(`建排课失败`);
  }
  log(`  排课 id=${scheduleId}`);

  // ===== A) 考勤到课 → 扣 1 课时 =====
  log("\n--- A) 考勤到课 → 第 1 期应消耗 1 课时并确认教材 ---");
  const attRes = await api(`/api/schedules/${scheduleId}/attendance`, {
    method: "POST",
    body: JSON.stringify({
      scheduleId,
      records: [{ studentId, status: 1, deduct: 1 }],
    }),
  });
  log(`  考勤: ${JSON.stringify(attRes.body).slice(0, 200)}`);
  if (!attRes.body?.success) {
    failures.push(`A0. 考勤失败: ${JSON.stringify(attRes.body)}`);
  }
  const attendanceId = attRes.body?.data?.[0]?.attendanceId;

  const det1 = await api(`/api/orders/${orderId}`);
  const ps1 = det1.body?.data?.items?.[0]?.periods ?? [];
  log(`  期 consumed: ${ps1.map(p => p.consumedHours).join(",")} recognized: ${ps1.map(p => p.textbookRevenueRecognized).join(",")}`);
  if (ps1[0]?.consumedHours !== 1) failures.push(`A1. 第1期 consumedHours 应 1，实际 ${ps1[0]?.consumedHours}`);
  if (!ps1[0]?.textbookRevenueRecognized) failures.push(`A2. 第1期 textbookRevenueRecognized 应 true`);
  if (!ps1[0]?.textbookRecognizedAt) failures.push(`A3. 第1期 textbookRecognizedAt 应非空`);
  if (ps1.slice(1).some((p) => p.consumedHours !== 0 || p.textbookRevenueRecognized)) {
    failures.push(`A4. 第 2-4 期不应动`);
  }
  if (!failures.some((f) => f.startsWith("A"))) log("✅ A) 首次消耗触发教材收入确认");

  // ===== B) 修改考勤为缺课 → 回滚 =====
  log("\n--- B) 改为缺课 → 第 1 期 consumedHours 回到 0，但 textbookRecognized 保留 true（保守策略） ---");
  if (attendanceId) {
    const modRes = await api(`/api/schedules/${scheduleId}/attendance`, {
      method: "PUT",
      body: JSON.stringify({ _action: "modify", attendanceId, newStatus: 4 }),
    });
    log(`  修改考勤: ${JSON.stringify(modRes.body).slice(0, 200)}`);
    const det2 = await api(`/api/orders/${orderId}`);
    const ps2 = det2.body?.data?.items?.[0]?.periods ?? [];
    log(`  期 consumed: ${ps2.map(p => p.consumedHours).join(",")} recognized: ${ps2.map(p => p.textbookRevenueRecognized).join(",")}`);
    if (ps2[0]?.consumedHours !== 0) failures.push(`B1. 第1期 consumedHours 回滚应为 0，实际 ${ps2[0]?.consumedHours}`);
    if (!ps2[0]?.textbookRevenueRecognized) failures.push(`B2. 第1期 textbookRecognized 应保留 true（保守策略）`);
    if (!failures.some((f) => f.startsWith("B"))) log("✅ B) 回滚只减 consumedHours，教材确认状态保留");
  } else {
    failures.push("B0. 缺少 attendanceId");
  }

  // ===== 清理（按依赖顺序） =====
  log("\n--- 清理 ---");
  await api(`/api/schedules/${scheduleId}/attendance`, { method: "DELETE" });
  await api(`/api/schedules/${scheduleId}`, { method: "DELETE" });
  await api(`/api/classes/${classId}`, { method: "DELETE" });
  await api(`/api/orders/${orderId}`, { method: "DELETE" });
  await api(`/api/skus/${sku.id}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });
  await api(`/api/goods?id=${tbId}`, { method: "DELETE" });
  await api(`/api/students/${studentId}`, { method: "DELETE" });

  log("\n========== 结果 ==========");
  if (failures.length === 0) {
    log("🎉 Phase 4 批次 1 全部断言通过");
    process.exitCode = 0;
  } else {
    log(`❌ ${failures.length} 条失败:`);
    for (const f of failures) log(`  - ${f}`);
    process.exitCode = 1;
  }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
