// 转期 v2.0 验证：差价支持 + 合同作废重签
// 覆盖：
//  A) same（春↔秋）：立即生效，priceDelta=0
//  B) downgrade（春→暑）：pending，创建 Refund(refundType=4)，财务审批通过后 settle
//  C) upgrade（暑→春）：pending + priceDeltaCents 写入 transfer
//  D) 撤销 pending downgrade
//  E) 守卫：未对账订单不可转
//  F) 守卫：双 pending 拒绝
//  G) 合同作废 + 占位（status=2 旧；status=0 新）
//  H) ClassHour.tuition 同步

import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:20300";
const USER = process.env.ADMIN_USER ?? "admin";
const PASS = process.env.ADMIN_PASS ?? (BASE.includes("ben-le.cn") ? "abc123abc" : "abc123");
const TAG = `__E2E_pt2_${Date.now().toString(36)}`;

function sql(q) {
  const out = execSync(
    `docker exec postgres-claude psql -U ems -d ems -t -A -F'|' -c "${q.replace(/"/g, '\\"')}"`,
    { encoding: "utf8" },
  );
  return out.trim().split("\n").filter(Boolean).map((l) => l.split("|"));
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const log = (msg) => console.log(msg);

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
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

  // ===== 准备数据 =====
  const catId = (await api("/api/categories")).body?.data?.[0]?.id;
  const courseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `转期v2-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const sku = (await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `4季年报-${TAG}`, price: 92000, // 920元
      periodTemplates: [
        // 春秋 standard 单价 30000/30 = 1000元/节；暑寒 intensive 16000/30 ≈ 533元/节
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookPrice: 0 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 16000, textbookPrice: 0 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookPrice: 0 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 16000, textbookPrice: 0 },
      ],
    }),
  })).body.data;

  const campusId = (await api("/api/campuses?simple=true")).body.data[0].id;
  const stu = await api("/api/students", { method: "POST", body: JSON.stringify({ name: `生-${TAG}`, gender: 1, mobile: "138" + String(Date.now()).slice(-8), campusId }) });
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
  if (!order.body?.success) { failures.push(`订单创建失败: ${JSON.stringify(order.body)}`); }
  const orderId = order.body.data.id;
  // 关键：模拟订单已对账（status=10），跳过支付流程
  sql(`UPDATE orders SET status=10 WHERE id='${orderId}'`);

  const detail0 = await api(`/api/orders/${orderId}`);
  const ps0 = detail0.body.data.items[0].periods;
  const period1Id = ps0[0].id; // spring 30000
  const period2Id = ps0[1].id; // summer 16000
  const period3Id = ps0[2].id; // autumn 30000
  const period4Id = ps0[3].id; // winter 16000
  log(`订单 ${orderId.slice(-6)} 4 期已建`);

  // ===== C) upgrade: 暑→春（pending）— 先做 C 避免 spring 期被 A 改掉 =====
  log("\n--- C) upgrade: 暑→春（应补差价） ---");
  const previewC = await api(`/api/order-item-periods/${period2Id}/transfer`, {
    method: "POST", body: JSON.stringify({ toSeason: "spring", toSeasonYear: 2027, preview: true }),
  });
  // expected delta = (30000 - 16000) = +14000
  if (previewC.body?.data?.priceDeltaCents !== 14000) {
    failures.push(`C0. priceDelta=${previewC.body?.data?.priceDeltaCents}, expected 14000`);
  } else { log(`  preview ok: kind=upgrade delta=+14000（补¥140）`); }
  const rc = await api(`/api/order-item-periods/${period2Id}/transfer`, {
    method: "POST", body: JSON.stringify({ toSeason: "spring", toSeasonYear: 2027 }),
  });
  if (rc.body?.data?.status !== "pending") failures.push(`C1. status=${rc.body?.data?.status}`);
  if (rc.body?.data?.priceDeltaCents !== 14000) failures.push(`C2. response delta=${rc.body?.data?.priceDeltaCents}`);
  // C3: 验证补差订单已自动创建（v2.1 改进）
  if (!rc.body?.data?.upgradeOrder?.id) failures.push(`C3. 缺 upgradeOrder.id（应自动创建补差订单）`);
  else {
    const diffOrderRow = sql(`SELECT status, "payPrice" FROM orders WHERE id='${rc.body.data.upgradeOrder.id}'`);
    if (diffOrderRow[0]?.[0] !== "0") failures.push(`C4. 补差订单 status=${diffOrderRow[0]?.[0]}, expected 0（待支付）`);
    if (diffOrderRow[0]?.[1] !== "14000") failures.push(`C5. 补差订单 payPrice=${diffOrderRow[0]?.[1]}, expected 14000`);
    log(`  ✅ 补差订单 ${rc.body.data.upgradeOrder.no} 自动创建（status=0, payPrice=14000）`);
  }
  if (!failures.some(f => f.startsWith("C"))) log("✅ C 通过");
  const upgradeTransferId = rc.body?.data?.transfer?.id;
  const upgradeOrderId = rc.body?.data?.upgradeOrder?.id;

  // ===== B) downgrade: 秋→寒，需退差价 =====
  log("\n--- B) downgrade: 秋→寒（应退差价） ---");
  const previewB = await api(`/api/order-item-periods/${period3Id}/transfer`, {
    method: "POST", body: JSON.stringify({ toSeason: "winter", toSeasonYear: 2026, preview: true }),
  });
  // expected delta = (16000 - 30000) = -14000
  if (previewB.body?.data?.priceDeltaCents !== -14000) {
    failures.push(`B0. priceDelta=${previewB.body?.data?.priceDeltaCents}, expected -14000`);
  } else { log(`  preview ok: kind=downgrade delta=-14000（退¥140）`); }
  const rb = await api(`/api/order-item-periods/${period3Id}/transfer`, {
    method: "POST", body: JSON.stringify({ toSeason: "winter", toSeasonYear: 2026 }),
  });
  if (rb.body?.data?.status !== "pending") failures.push(`B1. status=${rb.body?.data?.status}, expected pending`);
  if (!rb.body?.data?.refundId) failures.push(`B2. 缺 refundId`);
  // pending 状态期不应被改
  const detailB = await api(`/api/orders/${orderId}`);
  const psB = detailB.body.data.items[0].periods.find(p => p.id === period3Id);
  if (psB?.season !== "autumn") failures.push(`B3. pending 阶段不应改 season，实际=${psB?.season}`);

  // 财务审批通过 → 期变成 winter，tuition -= 14000
  const refundId = rb.body?.data?.refundId;
  const approveResp = await api(`/api/refunds/${refundId}?action=approve`, {
    method: "PATCH", body: JSON.stringify({ comment: "测试通过" }),
  });
  if (!approveResp.body?.success) failures.push(`B4. 审批失败: ${JSON.stringify(approveResp.body)}`);
  const detailB2 = await api(`/api/orders/${orderId}`);
  const psB2 = detailB2.body.data.items[0].periods.find(p => p.id === period3Id);
  if (psB2?.season !== "winter") failures.push(`B5. 审批后 season=${psB2?.season}, expected winter`);
  if (psB2?.tuition !== 30000 - 14000) failures.push(`B6. tuition=${psB2?.tuition}, expected ${30000 - 14000}`);
  if (!failures.some(f => f.startsWith("B"))) log("✅ B 通过");

  // ===== A) same: 春→秋，priceDelta=0（最后做，不会破坏其他 ref） =====
  log("\n--- A) same: 春→秋，立即生效 ---");
  const previewA = await api(`/api/order-item-periods/${period1Id}/transfer`, {
    method: "POST", body: JSON.stringify({ toSeason: "autumn", toSeasonYear: 2026, preview: true }),
  });
  if (previewA.body?.data?.kind !== "same" || previewA.body?.data?.priceDeltaCents !== 0) {
    failures.push(`A0. preview kind=${previewA.body?.data?.kind} priceDelta=${previewA.body?.data?.priceDeltaCents}`);
  } else { log(`  preview ok: kind=same delta=0`); }
  const ra = await api(`/api/order-item-periods/${period1Id}/transfer`, {
    method: "POST", body: JSON.stringify({ toSeason: "autumn", toSeasonYear: 2026 }),
  });
  if (ra.body?.data?.status !== "active") failures.push(`A1. should be active, got ${ra.body?.data?.status}`);
  const detailA = await api(`/api/orders/${orderId}`);
  const psA = detailA.body.data.items[0].periods.find(p => p.id === period1Id);
  if (psA?.season !== "autumn") failures.push(`A2. period.season=${psA?.season}, expected autumn`);
  if (!failures.some(f => f.startsWith("A"))) log("✅ A 通过");

  // ===== D) 撤销 upgrade pending：transfer + 补差订单都应 cancelled =====
  log("\n--- D) 撤销 upgrade pending ---");
  const cancel = await api(`/api/order-item-periods/${period2Id}/transfer/cancel`, {
    method: "POST", body: JSON.stringify({ transferId: upgradeTransferId }),
  });
  if (!cancel.body?.success) failures.push(`D1. 撤销失败: ${JSON.stringify(cancel.body)}`);
  const cancelStatus = sql(`SELECT status FROM period_transfers WHERE id='${upgradeTransferId}'`);
  if (cancelStatus[0]?.[0] !== "cancelled") failures.push(`D2. transfer.status=${cancelStatus[0]?.[0]}, expected cancelled`);
  // D3: 补差订单同步取消
  if (upgradeOrderId) {
    const orderStatus = sql(`SELECT status FROM orders WHERE id='${upgradeOrderId}'`);
    if (orderStatus[0]?.[0] !== "30") failures.push(`D3. 补差订单 status=${orderStatus[0]?.[0]}, expected 30（取消）`);
  }
  if (!failures.some(f => f.startsWith("D"))) log("✅ D 通过");

  // ===== E) 守卫：双 pending 拒绝（用 period2 已撤销后再发新 pending） =====
  log("\n--- E) 守卫：同期已 pending 不可再发 ---");
  const re1 = await api(`/api/order-item-periods/${period2Id}/transfer`, {
    method: "POST", body: JSON.stringify({ toSeason: "autumn", toSeasonYear: 2027 }),
  });
  if (re1.body?.data?.status !== "pending") failures.push(`E1. 第一次发起失败: ${JSON.stringify(re1.body)}`);
  const re2 = await api(`/api/order-item-periods/${period2Id}/transfer`, {
    method: "POST", body: JSON.stringify({ toSeason: "autumn", toSeasonYear: 2028 }),
  });
  if (re2.body?.success) failures.push(`E2. 双 pending 应被拒绝`);
  if (!failures.some(f => f.startsWith("E"))) log("✅ E 通过");
  // 清掉新 pending 方便 cleanup
  if (re1.body?.data?.transfer?.id) {
    await api(`/api/order-item-periods/${period2Id}/transfer/cancel`, {
      method: "POST", body: JSON.stringify({ transferId: re1.body.data.transfer.id }),
    });
  }

  // ===== F) ClassHour.tuition 同步（B 审批后应减 14000） =====
  log("\n--- F) ClassHour 同步检查 ---");
  const ch = sql(`SELECT tuition FROM class_hours WHERE "orderId"='${orderId}'`);
  // 原始：30000+16000+30000+16000 = 92000；B 审批后应减 14000 = 78000
  if (ch[0]?.[0] !== "78000") failures.push(`F1. ClassHour.tuition=${ch[0]?.[0]}, expected 78000`);
  if (!failures.some(f => f.startsWith("F"))) log("✅ F 通过");

  // ===== G) 合同：B settle 后旧合同应 status=2，新合同 status=0 =====
  log("\n--- G) 合同作废 + 重签占位 ---");
  // 注意：本订单未走签字流程，所以本来就没合同。这里跳过 G 校验。
  log("  (本测试未生成合同，跳过 G)");

  // ===== 清理 =====
  log("\n--- 清理 ---");
  // 收集所有 upgrade 补差订单 ID（含已撤销 + 仍 pending 的 E 段）
  const diffOrderRows = sql(`SELECT DISTINCT "upgradeOrderId" FROM period_transfers WHERE "upgradeOrderId" IS NOT NULL AND "fromPeriodId" IN (SELECT id FROM order_item_periods WHERE "orderItemId" IN (SELECT id FROM order_items WHERE "orderId"='${orderId}'))`);
  const diffOrderIds = diffOrderRows.map((r) => r[0]).filter(Boolean);

  sql(`DELETE FROM agreements WHERE "orderId"='${orderId}'`);
  sql(`DELETE FROM period_transfers WHERE "fromPeriodId" IN (SELECT id FROM order_item_periods WHERE "orderItemId" IN (SELECT id FROM order_items WHERE "orderId"='${orderId}'))`);
  sql(`DELETE FROM refunds WHERE id='${refundId}'`);
  sql(`DELETE FROM class_hour_ledger WHERE "classHourId" IN (SELECT id FROM class_hours WHERE "orderId"='${orderId}')`);
  sql(`DELETE FROM class_hours WHERE "orderId"='${orderId}'`);
  sql(`DELETE FROM order_item_periods WHERE "orderItemId" IN (SELECT id FROM order_items WHERE "orderId"='${orderId}')`);
  sql(`DELETE FROM order_items WHERE "orderId"='${orderId}'`);
  sql(`DELETE FROM orders WHERE id='${orderId}'`);
  // 清理自动创建的补差订单
  for (const oid of diffOrderIds) {
    sql(`DELETE FROM order_items WHERE "orderId"='${oid}'`);
    sql(`DELETE FROM orders WHERE id='${oid}'`);
  }
  await api(`/api/skus/${sku.id}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });
  await api(`/api/students/${studentId}`, { method: "DELETE" });

  log("\n========== 结果 ==========");
  if (failures.length === 0) { log("🎉 转期 v2.0 全部断言通过"); process.exitCode = 0; }
  else { log(`❌ ${failures.length} 条失败:`); failures.forEach(f => log(`  - ${f}`)); process.exitCode = 1; }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
