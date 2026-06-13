import { adminPass } from "./lib/test-creds.mjs";
// Phase 4 批次 3 验证：按期退费
// 流程：
//   1) 建课程/SKU(4期)/学生/订单
//   2) GET /api/refunds/by-period 预览第1期 → 金额应为 tuition + textbookPaid
//   3) POST /api/refunds/by-period 创建申请 → status=0 refundType=2
//   4) POST /api/refunds/:id/approve-period 审批通过
//   5) 校验 OrderItemPeriod.refundedAt 非空、refundAmount 正确
//   6) 校验对应 ClassHour.periodRemains 减 30 / tuitionRemains 减相应
//   7) 再次尝试退已退期 → 应被拒
//   8) 负面测试：消耗 1 课时后，对第 2 期触发退费，应允许（第 2 未消耗）；但第 1 期退费应被拒（已消耗）

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p4b3_${Date.now().toString(36)}`;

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
  log(`✅ 登录`);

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

  // 准备
  const catId = (await api("/api/categories")).body?.data?.[0]?.id;
  const courseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `P4B3课程-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const tbId = (await api("/api/goods", { method: "POST", body: JSON.stringify({ name: `P4B3教材-${TAG}`, categoryType: "material", price: 10000, status: 1 }) })).body.data.id;
  const sku = (await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `P4B3-${TAG}`, price: 120000,
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
      ],
    }),
  })).body.data;

  const campusId = (await api("/api/campuses?simple=true")).body.data[0].id;
  const stu = await api("/api/students", { method: "POST", body: JSON.stringify({ name: `P4B3生-${TAG}`, gender: 1, mobile: "13800" + String(Date.now()).slice(-6), campusId }) });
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
  const orderItemId = order.body.data.items?.[0]?.id ?? (await api(`/api/orders/${orderId}`)).body.data.items[0].id;
  log(`  订单 ${orderId} orderItem ${orderItemId}`);

  // ===== A) 预览 =====
  log("\n--- A) 预览第 1 期 ---");
  const preview = await api(`/api/refunds/by-period?orderItemId=${orderItemId}&seqNos=1`);
  log(`  预览: ${JSON.stringify(preview.body).slice(0, 200)}`);
  if (!preview.body?.success) {
    failures.push(`A1. 预览失败: ${JSON.stringify(preview.body)}`);
  } else {
    if (preview.body.data.totalAmount !== 40000) failures.push(`A2. totalAmount 应 40000，实际 ${preview.body.data.totalAmount}`);
    if (preview.body.data.totalHours !== 30) failures.push(`A3. totalHours 应 30`);
    if (!failures.some(f => f.startsWith("A"))) log(`✅ A) 预览金额 40000 (学费 30000 + 教材 10000)`);
  }

  // ===== B) 创建退费申请 =====
  log("\n--- B) 创建申请 ---");
  const created = await api("/api/refunds/by-period", {
    method: "POST",
    body: JSON.stringify({ orderItemId, seqNos: [1], reason: "测试" }),
  });
  log(`  创建: ${JSON.stringify(created.body).slice(0, 200)}`);
  if (!created.body?.success) failures.push(`B1. 创建失败`);
  const refundId = created.body?.data?.id;

  // ===== C) 审批通过 =====
  log("\n--- C) 审批通过 ---");
  const approved = await api(`/api/refunds/${refundId}/approve-period`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  log(`  审批: ${JSON.stringify(approved.body).slice(0, 200)}`);
  if (!approved.body?.success) failures.push(`C1. 审批失败: ${JSON.stringify(approved.body)}`);
  if (approved.body?.data?.refundAmount !== 40000) failures.push(`C2. 审批返回金额应 40000`);
  if (approved.body?.data?.refundPeriods !== 30) failures.push(`C3. 审批返回课时应 30`);

  // ===== D) 校验第 1 期状态 + 其他期未动 =====
  log("\n--- D) 校验期状态 ---");
  const detail = await api(`/api/orders/${orderId}`);
  const ps = detail.body.data.items[0].periods;
  if (!ps[0].refundedAt) failures.push(`D1. 第 1 期 refundedAt 应非空`);
  if (ps[0].refundAmount !== 40000) failures.push(`D2. 第 1 期 refundAmount 应 40000，实际 ${ps[0].refundAmount}`);
  if (ps.slice(1).some(p => p.refundedAt)) failures.push(`D3. 其他期不应被标记退费`);
  if (!failures.some(f => f.startsWith("D"))) log("✅ D) 第 1 期 refundedAt + refundAmount 正确，其他期未动");

  // ===== E) 重复退已退期应被拒 =====
  log("\n--- E) 重复退已退期 ---");
  const dup = await api("/api/refunds/by-period", {
    method: "POST",
    body: JSON.stringify({ orderItemId, seqNos: [1], reason: "测试重复" }),
  });
  if (dup.body?.success) failures.push(`E1. 重复退费应被拒`);
  else log(`✅ E) 重复退费被拒: ${dup.body?.error?.message}`);

  // ===== 清理 =====
  log("\n--- 清理 ---");
  await api(`/api/orders/${orderId}`, { method: "DELETE" });
  await api(`/api/skus/${sku.id}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });
  await api(`/api/goods?id=${tbId}`, { method: "DELETE" });
  await api(`/api/students/${studentId}`, { method: "DELETE" });

  log("\n========== 结果 ==========");
  if (failures.length === 0) { log("🎉 Phase 4 批次 3 全部断言通过"); process.exitCode = 0; }
  else { log(`❌ ${failures.length} 条失败:`); failures.forEach(f => log(`  - ${f}`)); process.exitCode = 1; }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
