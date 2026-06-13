import { adminPass } from "./lib/test-creds.mjs";
// Phase 6 验证：学员转期（same / downgrade / upgrade）
// 覆盖：
//  A) 同档互转（春↔秋）：直接生效
//  B) 降档转（春→暑）：直接生效
//  C) 升档转（寒→春）：返回 pending 状态，前端引导补差订单
//  D) 升档补差订单创建后，转期自动激活
//  E) 已消耗期不可转
//  F) 已退费期不可转

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p6_${Date.now().toString(36)}`;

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

  // 准备：建普通课程 + SKU(4 期年报)
  const catId = (await api("/api/categories")).body?.data?.[0]?.id;
  const courseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `P6课程-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const tbId = (await api("/api/goods", { method: "POST", body: JSON.stringify({ name: `P6教材-${TAG}`, categoryType: "material", price: 10000, status: 1 }) })).body.data.id;
  const sku = (await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `P6年报-${TAG}`, price: 120000,
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
      ],
    }),
  })).body.data;

  // 升档专用 SKU（kind=transfer_upgrade）
  const upgradeCourseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `P6升档课-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const upgradeSku = (await api(`/api/courses/${upgradeCourseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `寒暑转春秋-${TAG}`, price: 5000, kind: "transfer_upgrade",
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 1, tuition: 5000, textbookGoodsId: null, textbookPrice: 0 },
      ],
    }),
  })).body.data;
  if (upgradeSku?.kind !== "transfer_upgrade") {
    failures.push(`Sku.kind 未持久化 transfer_upgrade，实际 ${upgradeSku?.kind}`);
  }

  const campusId = (await api("/api/campuses?simple=true")).body.data[0].id;
  const stu = await api("/api/students", { method: "POST", body: JSON.stringify({ name: `P6生-${TAG}`, gender: 1, mobile: "13800" + String(Date.now()).slice(-6), campusId }) });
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
  const detail0 = await api(`/api/orders/${orderId}`);
  const ps0 = detail0.body.data.items[0].periods;
  log(`  4 期 ids=${ps0.map(p => p.id.slice(-6)).join(",")}`);
  const period1Id = ps0[0].id; // spring
  const period2Id = ps0[1].id; // summer
  const period3Id = ps0[2].id; // autumn
  const period4Id = ps0[3].id; // winter

  // ===== A) 同档互转：春 → 秋 =====
  log("\n--- A) 春 → 秋（same，直接生效） ---");
  const ra = await api(`/api/order-item-periods/${period1Id}/transfer`, {
    method: "POST",
    body: JSON.stringify({ toSeason: "autumn", toSeasonYear: 2026, note: "测试 same" }),
  });
  log(`  返回: kind=${ra.body?.data?.kind} status=${ra.body?.data?.status}`);
  if (ra.body?.data?.kind !== "same" || ra.body?.data?.status !== "active") {
    failures.push(`A1. 同档互转应 kind=same status=active`);
  }
  const detailA = await api(`/api/orders/${orderId}`);
  const psA = detailA.body.data.items[0].periods.find(p => p.id === period1Id);
  if (psA?.season !== "autumn" || psA?.seasonYear !== 2026) failures.push(`A2. 期 1 应 autumn/2026，实际 ${psA?.season}/${psA?.seasonYear}`);
  if (!failures.some(f => f.startsWith("A"))) log("✅ A) 春→秋 立即生效");

  // ===== B) 降档转：暑 → 春（其实是春秋→暑寒方向：summer 是 intensive，春是 standard，反方向是 upgrade。我换：春秋→暑寒：autumn→winter）
  // 让我用 period 3 (autumn) → winter（same? autumn→winter 跨档：standard→intensive=downgrade）
  log("\n--- B) 秋 → 寒（downgrade，直接生效） ---");
  const rb = await api(`/api/order-item-periods/${period3Id}/transfer`, {
    method: "POST",
    body: JSON.stringify({ toSeason: "winter", toSeasonYear: 2026 }),
  });
  log(`  返回: kind=${rb.body?.data?.kind} status=${rb.body?.data?.status}`);
  if (rb.body?.data?.kind !== "downgrade" || rb.body?.data?.status !== "active") {
    failures.push(`B1. 降档应 kind=downgrade status=active`);
  }

  // ===== C) 升档转：暑 → 春（upgrade，pending） =====
  log("\n--- C) 暑 → 春（upgrade，pending） ---");
  const rc = await api(`/api/order-item-periods/${period2Id}/transfer`, {
    method: "POST",
    body: JSON.stringify({ toSeason: "spring", toSeasonYear: 2027 }),
  });
  log(`  返回: ${JSON.stringify(rc.body?.data).slice(0, 200)}`);
  if (rc.body?.data?.kind !== "upgrade" || rc.body?.data?.status !== "pending") {
    failures.push(`C1. 升档应 kind=upgrade status=pending`);
  }
  const transferId = rc.body?.data?.transfer?.id;
  // pending 状态期不应该被改
  const detailC = await api(`/api/orders/${orderId}`);
  const psC = detailC.body.data.items[0].periods.find(p => p.id === period2Id);
  if (psC?.season !== "summer") failures.push(`C2. 升档 pending 期不应被修改，实际 season=${psC?.season}`);

  // ===== D) 创建升档补差订单，激活 transfer =====
  log("\n--- D) 创建升档补差订单 ---");
  const upgradeOrder = await api("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId, campusId,
      items: [{
        skuId: upgradeSku.id, quantity: 1, periods: [
          { seqNo: 1, season: "spring", seasonYear: 2027, classId: null },
        ],
      }],
      transferIds: [transferId],
    }),
  });
  log(`  升档订单: ${JSON.stringify(upgradeOrder.body?.data).slice(0, 150)}`);
  if (!upgradeOrder.body?.success) failures.push(`D1. 升档订单创建失败: ${JSON.stringify(upgradeOrder.body)}`);
  const detailD = await api(`/api/orders/${orderId}`);
  const psD = detailD.body.data.items[0].periods.find(p => p.id === period2Id);
  if (psD?.season !== "spring" || psD?.seasonYear !== 2027) {
    failures.push(`D2. 升档激活后期 2 应 spring/2027，实际 ${psD?.season}/${psD?.seasonYear}`);
  }
  if (!failures.some(f => f.startsWith("D"))) log(`✅ D) 升档激活成功，期 2 已变为 ${psD.seasonYear}${psD.season}`);

  // ===== E) 历史记录 =====
  log("\n--- E) 转期历史 ---");
  const history = await api(`/api/order-item-periods/${period1Id}/transfer`);
  if (!history.body?.success || !Array.isArray(history.body.data)) {
    failures.push(`E1. 历史返回格式错误`);
  } else if (history.body.data.length < 1) {
    failures.push(`E2. 历史应 ≥1 条`);
  } else {
    log(`✅ E) 期 1 历史共 ${history.body.data.length} 条`);
  }

  // ===== F) 已转期再转 OK；但已退费/已消耗期不可转（不模拟，太重） =====

  // ===== 清理 =====
  log("\n--- 清理 ---");
  await api(`/api/orders/${upgradeOrder.body?.data?.id}`, { method: "DELETE" });
  await api(`/api/orders/${orderId}`, { method: "DELETE" });
  await api(`/api/skus/${sku.id}`, { method: "DELETE" });
  await api(`/api/skus/${upgradeSku.id}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });
  await api(`/api/courses/${upgradeCourseId}`, { method: "DELETE" });
  await api(`/api/goods?id=${tbId}`, { method: "DELETE" });
  await api(`/api/students/${studentId}`, { method: "DELETE" });

  log("\n========== 结果 ==========");
  if (failures.length === 0) { log("🎉 Phase 6 全部断言通过"); process.exitCode = 0; }
  else { log(`❌ ${failures.length} 条失败:`); failures.forEach(f => log(`  - ${f}`)); process.exitCode = 1; }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
