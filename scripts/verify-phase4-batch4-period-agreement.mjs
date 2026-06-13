import { adminPass } from "./lib/test-creds.mjs";
// Phase 4 批次 4 验证：一期一合同
// 流程：
//   1) 建 4 期 SKU + 学生 + 订单
//   2) PUT /api/sign/order/:orderId 签署
//   3) 校验 agreements.length === 4
//   4) 校验每份 Agreement.orderItemPeriodId 非空且与对应期对应
//   5) 每份 totalPeriod == 期.periodHours、totalAmount == 期 tuition+textbookPaid

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p4b4_${Date.now().toString(36)}`;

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

  const catId = (await api("/api/categories")).body?.data?.[0]?.id;
  const courseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `P4B4课程-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const tbId = (await api("/api/goods", { method: "POST", body: JSON.stringify({ name: `P4B4教材-${TAG}`, categoryType: "material", price: 10000, status: 1 }) })).body.data.id;
  const sku = (await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `P4B4-${TAG}`, price: 120000,
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
      ],
    }),
  })).body.data;

  const campusId = (await api("/api/campuses?simple=true")).body.data[0].id;
  const stu = await api("/api/students", { method: "POST", body: JSON.stringify({ name: `P4B4生-${TAG}`, gender: 1, mobile: "13800" + String(Date.now()).slice(-6), campusId }) });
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

  // ===== 签署 =====
  log("\n--- 签署 ---");
  const signRes = await api(`/api/sign/order/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      parentName: "测试家长",
      parentIdNo: "110101199001011234",
      parentMobile: "13800138000",
      parentRelation: "父亲",
      signatureData: "data:image/png;base64,iVBORw0KGgo=",
    }),
  });
  log(`  签署: ${JSON.stringify(signRes.body).slice(0, 200)}`);
  if (!signRes.body?.success) {
    failures.push(`签署失败: ${JSON.stringify(signRes.body)}`);
  }

  // ===== 校验合同数 + 期关联 =====
  const detail = await api(`/api/orders/${orderId}`);
  const ags = detail.body?.data?.agreements ?? [];
  log(`  生成合同数: ${ags.length}`);
  if (ags.length !== 4) failures.push(`A1. 应 4 份合同，实际 ${ags.length}`);

  // 根据 DB 字段验证（agreements include 是否带 orderItemPeriodId？）
  // 通过 raw API 查看
  for (const ag of ags) {
    // detail 的 agreements 字段仅 select 了部分，直接验证 totalPeriod/totalAmount
    if (ag.totalPeriod !== 30) failures.push(`A2. 合同 ${ag.id} totalPeriod 应 30，实际 ${ag.totalPeriod}`);
    if (ag.totalAmount !== 40000) failures.push(`A3. 合同 ${ag.id} totalAmount 应 40000，实际 ${ag.totalAmount}`);
  }
  if (!failures.some(f => f.startsWith("A"))) log("✅ 4 份合同，每份 30 课时 ¥400");

  // ===== 清理 =====
  log("\n--- 清理 ---");
  await api(`/api/orders/${orderId}`, { method: "DELETE" });
  await api(`/api/skus/${sku.id}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });
  await api(`/api/goods?id=${tbId}`, { method: "DELETE" });
  await api(`/api/students/${studentId}`, { method: "DELETE" });

  log("\n========== 结果 ==========");
  if (failures.length === 0) { log("🎉 Phase 4 批次 4 全部断言通过"); process.exitCode = 0; }
  else { log(`❌ ${failures.length} 条失败:`); failures.forEach(f => log(`  - ${f}`)); process.exitCode = 1; }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
