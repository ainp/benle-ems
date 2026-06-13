import { adminPass } from "./lib/test-creds.mjs";
// Phase 5 验证：待审批订单接口返回 items + periods，供小程序按期展示
// 流程：
//   1) 建教材/课程/4 期 SKU
//   2) 建"需审批"的 DiscountPolicy（由 admin 审批）
//   3) 建学生 + 下订单使用该 policy → approvalStatus=1
//   4) GET /api/orders/pending-approvals
//   5) 断言 items.length≥1，items[0].periods.length=4，每期字段齐全

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p5_${Date.now().toString(36)}`;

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
  const courseId = (await api("/api/courses", { method: "POST", body: JSON.stringify({ name: `P5课程-${TAG}`, categoryId: catId, status: 1 }) })).body.data.id;
  const tbId = (await api("/api/goods", { method: "POST", body: JSON.stringify({ name: `P5教材-${TAG}`, categoryType: "material", price: 10000, status: 1 }) })).body.data.id;
  const sku = (await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `P5年报-${TAG}`, price: 120000,
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 30000, textbookGoodsId: tbId, textbookPrice: 10000 },
      ],
    }),
  })).body.data;

  // 找/建需审批策略：approverType=1 校区校长，我们用 admin 不符合 campus_admin。但审批人从 admin_user 或 campus_admin 决定。
  // 简化：我们使用 needApproval=true + approverType=1，批准人就是 campus_admin 用户。
  // 查一下 admin 的 userId。
  const me = await api("/api/auth/session");
  log(`  session: ${JSON.stringify(me.body).slice(0, 200)}`);
  const myUserId = me.body?.user?.id;
  log(`  我 userId=${myUserId}`);
  if (!myUserId) throw new Error("无法从 /api/auth/session 拿到 userId");

  // 创建政策，approverType=2 指定 admin
  const policy = (await api("/api/discount-policies", {
    method: "POST",
    body: JSON.stringify({
      name: `P5待审-${TAG}`,
      type: 1, value: 50000, scope: 0, applyTo: "tuition",
      needApproval: true, approverType: 2, approverUserId: myUserId,
      status: 1, sort: 0,
    }),
  })).body?.data;
  if (!policy?.id) throw new Error(`建策略失败: ${JSON.stringify(policy)}`);
  log(`  policy id=${policy.id}`);

  const campusId = (await api("/api/campuses?simple=true")).body.data[0].id;
  const stu = await api("/api/students", { method: "POST", body: JSON.stringify({ name: `P5生-${TAG}`, gender: 1, mobile: "13800" + String(Date.now()).slice(-6), campusId }) });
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
      discountPolicyIds: [policy.id],
    }),
  });
  if (!order.body?.success) throw new Error(`建订单失败: ${JSON.stringify(order.body)}`);
  const orderId = order.body.data.id;
  log(`  订单 id=${orderId} approvalStatus=${order.body.data.approvalStatus}`);

  // ===== 验证：pending-approvals 返回 items + periods =====
  log("\n--- 查询 pending-approvals ---");
  const list = await api("/api/orders/pending-approvals");
  const approvals = list.body?.data ?? [];
  const target = approvals.find((a) => a.order.id === orderId);
  if (!target) {
    failures.push(`A1. 在 pending-approvals 中未找到订单 ${orderId}`);
    log(`  返回 ${approvals.length} 条，未命中`);
  } else {
    log(`  命中，order.items=${target.order.items?.length}`);
    if (!target.order.items || target.order.items.length === 0) {
      failures.push(`A2. order.items 应非空`);
    } else {
      const it = target.order.items[0];
      if (!it.periods || it.periods.length !== 4) {
        failures.push(`A3. items[0].periods 应 4 条，实际 ${it.periods?.length}`);
      } else {
        const p = it.periods[0];
        const requiredFields = ["id", "seqNo", "season", "seasonYear", "periodHours", "tuition", "textbookOriginalPrice", "textbookPaid"];
        for (const f of requiredFields) {
          if (!(f in p)) failures.push(`A4. 期缺字段 ${f}`);
        }
        if (p.seasonYear !== 2026) failures.push(`A5. 第1期 seasonYear 应 2026，实际 ${p.seasonYear}`);
        if (p.periodHours !== 30) failures.push(`A6. 第1期 periodHours 应 30`);
      }
      if (!failures.some(f => f.startsWith("A"))) log("✅ 返回按期明细字段齐全");
    }
  }

  // ===== 清理 =====
  log("\n--- 清理 ---");
  await api(`/api/orders/${orderId}`, { method: "DELETE" });
  await api(`/api/discount-policies/${policy.id}`, { method: "DELETE" });
  await api(`/api/skus/${sku.id}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });
  await api(`/api/goods?id=${tbId}`, { method: "DELETE" });
  await api(`/api/students/${studentId}`, { method: "DELETE" });

  log("\n========== 结果 ==========");
  if (failures.length === 0) { log("🎉 Phase 5 API 层按期数据齐全"); process.exitCode = 0; }
  else { log(`❌ ${failures.length} 条失败:`); failures.forEach(f => log(`  - ${f}`)); process.exitCode = 1; }
  await browser.close();
})().catch((e) => { console.error("❌", e); process.exit(1); });
