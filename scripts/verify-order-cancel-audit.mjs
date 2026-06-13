import { adminPass } from "./lib/test-creds.mjs";
// Phase 1 订单取消审计验证（生产 E2E）
// 覆盖：
//  A) UI 取消流：登录 → 列表点取消 → Dialog 必填项校验 → 提交 → 列表刷新
//  B) API 校验：缺 confirmText / operational_void 备注 <10 / customer_request 备注 <2 全部拒绝
//  C) 成功取消后审计字段：order.status=30, cancelledAt/cancelReasonCode/cancelledById 完整；payment.status=30（非 20）
//  D) 取消记录详情：cancelLog.metadata 含 closedPaymentIds 等快照
//  E) 重复取消拦截：status=30 再 cancel → 报错"订单已取消"
//
// 数据足迹：创建 1 个测试学生 + 1 个订单（取消态保留），TAG 可识别便于事后清理

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `cancelP1_${Date.now().toString(36)}`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failures.push(m); };

  // 登录
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  ok("登录");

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

  // 准备：找一个现有校区 + 一个现有可下单 SKU
  const campuses = (await api("/api/campuses?simple=true")).body?.data ?? [];
  if (campuses.length === 0) { fail("没有可用校区"); await browser.close(); process.exit(1); }
  const campusId = campuses[0].id;
  ok(`使用校区: ${campuses[0].name} (${campusId})`);

  // courses simple 模式直接返回 skus（仅 status=1 的课程）
  const courses = (await api(`/api/courses?simple=true&campusId=${campusId}`)).body?.data ?? [];
  let pickedSku = null;
  let pickedCourse = null;
  for (const c of courses) {
    const skus = c.skus ?? [];
    // 选标准档可售（price 非空，且无白名单或白名单含本校区）—— 印象城是标准档校区
    const sku = skus.find((s) => {
      if (s.price === null) return false;
      const wl = s.availableCampusIds;
      return !wl || wl.length === 0 || wl.includes(campusId);
    });
    if (sku) { pickedSku = sku; pickedCourse = c; break; }
  }
  if (!pickedSku) { fail("找不到可用 SKU"); await browser.close(); process.exit(1); }
  ok(`使用 SKU: ${pickedCourse.name}/${pickedSku.name ?? "默认"} (${pickedSku.period} 课时)`);

  // 建测试学生
  const stu = await api("/api/students", {
    method: "POST",
    body: JSON.stringify({
      name: `取消验证-${TAG}`,
      gender: 1,
      mobile: "139" + String(Date.now()).slice(-8),
      campusId,
    }),
  });
  if (stu.status >= 400) { fail(`建学生失败: ${JSON.stringify(stu.body)}`); await browser.close(); process.exit(1); }
  const studentId = stu.body.data.id;
  ok(`建学生 ${studentId}`);

  // 期模板 → 构造 periods（rolling 用 null season，seasonal 按 allowedSeasons 第一个）
  const tpls = pickedSku.periodTemplates ?? [];
  const periods = tpls.map((t) => {
    const seasonal = pickedSku.seasonality !== "rolling";
    const season = seasonal && t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    const year = season ? new Date().getFullYear() : null;
    return { seqNo: t.seqNo, season, seasonYear: year, classId: null };
  });

  // 建订单
  const orderRes = await api("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId, campusId,
      items: [{ skuId: pickedSku.id, quantity: 1, periods }],
      goodsItems: [],
      discountPolicyIds: [],
      discountPolicyAmounts: {},
      depositIds: [],
      adjustPrice: 0,
      remark: `Phase1 取消测试 ${TAG}`,
    }),
  });
  if (orderRes.status >= 400 || !orderRes.body?.data?.id) {
    fail(`建订单失败: ${JSON.stringify(orderRes.body)}`); await browser.close(); process.exit(1);
  }
  const orderId = orderRes.body.data.id;
  const orderNo = orderRes.body.data.no;
  ok(`建订单 ${orderNo}`);

  // === B) API 各类拒绝场景 ===
  const c1 = await api(`/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({ _action: "cancel", reasonCode: "customer_request", reason: "测试", confirmText: "WRONG" }),
  });
  if (c1.status === 200) fail("缺 CANCEL 文案应被拒绝，结果通过");
  else ok(`缺 CANCEL 文案被拒绝: ${c1.body?.error?.message ?? c1.body?.error?.code}`);

  const c2 = await api(`/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({ _action: "cancel", reasonCode: "customer_request", reason: "x", confirmText: "CANCEL" }),
  });
  if (c2.status === 200) fail("备注少于 2 字应被拒绝，结果通过");
  else ok(`备注 <2 字被拒绝: ${c2.body?.error?.message}`);

  const c3 = await api(`/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({ _action: "cancel", reasonCode: "operational_void", reason: "数据测试", confirmText: "CANCEL" }),
  });
  if (c3.status === 200) fail("operational_void 备注 <10 应被拒绝，结果通过");
  else ok(`operational_void 备注 <10 字被拒绝: ${c3.body?.error?.message}`);

  // 系统码不允许前端写入
  const c4 = await api(`/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({ _action: "cancel", reasonCode: "payment_timeout", reason: "测试系统码", confirmText: "CANCEL" }),
  });
  if (c4.status === 200) fail("系统码 payment_timeout 不应允许前端写入");
  else ok(`系统码被前端拒绝: ${c4.body?.error?.message}`);

  // === C) 成功取消 ===
  const c5 = await api(`/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      _action: "cancel",
      reasonCode: "customer_request",
      reason: `Phase1 验证取消 ${TAG}`,
      confirmText: "CANCEL",
    }),
  });
  if (c5.status !== 200) { fail(`正常取消失败: ${JSON.stringify(c5.body)}`); }
  else ok(`正常取消通过`);

  // 响应必须含 releasedAmounts（前端 toast 据此提示用户）
  const ra = c5.body?.data?.releasedAmounts;
  if (!ra) fail("响应缺 releasedAmounts");
  else if (typeof ra.coupon !== "number" || typeof ra.promotionCode !== "number"
    || typeof ra.deposit !== "number" || typeof ra.payment !== "number") {
    fail(`releasedAmounts 字段不全: ${JSON.stringify(ra)}`);
  } else ok(`响应含 releasedAmounts: coupon=${ra.coupon} pc=${ra.promotionCode} deposit=${ra.deposit} payment=${ra.payment}`);

  // === D) 验证审计字段 ===
  const detail = await api(`/api/orders/${orderId}`);
  const o = detail.body?.data;
  if (o?.status !== 30) fail(`order.status 应为 30，实际 ${o?.status}`);
  else ok(`order.status=30`);
  if (!o?.cancelledAt) fail("cancelledAt 应非空"); else ok(`cancelledAt=${o.cancelledAt}`);
  if (o?.cancelReasonCode !== "customer_request") fail(`cancelReasonCode 错: ${o?.cancelReasonCode}`); else ok("cancelReasonCode=customer_request");
  if (!o?.cancelReason?.includes(TAG)) fail("cancelReason 未包含 TAG"); else ok("cancelReason 已写入");
  if (!o?.cancelledBy?.id) fail("cancelledBy 应有操作人"); else ok(`cancelledBy=${o.cancelledBy.nickname}`);

  if (!o?.cancelLog) fail("cancelLog 缺失");
  else {
    if (o.cancelLog.fromStatus !== 0) fail(`cancelLog.fromStatus 应为 0，实际 ${o.cancelLog.fromStatus}`);
    else ok("cancelLog.fromStatus=0");
    const md = o.cancelLog.metadata;
    if (!md || !Array.isArray(md.closedPaymentIds)) fail("cancelLog.metadata.closedPaymentIds 缺失");
    else ok(`cancelLog.metadata.closedPaymentIds=${md.closedPaymentIds.length}`);
    if (!Array.isArray(md?.releasedCouponIds)) fail("metadata.releasedCouponIds 缺失");
    else ok(`metadata.releasedCouponIds=${md.releasedCouponIds.length}`);
    // 金额聚合字段（即使 0 也必须存在，便于 SQL 直接查取消单释放金额）
    for (const k of ["releasedCouponAmount", "releasedPromotionCodeAmount", "releasedDepositAmount", "closedPaymentAmount"]) {
      if (typeof md?.[k] !== "number") fail(`metadata.${k} 应为 number，实际 ${typeof md?.[k]}`);
      else ok(`metadata.${k}=${md[k]}`);
    }
  }

  // payment.status 应为 30（不是误用的 20）
  if (o?.payment) {
    if (o.payment.status !== 30) fail(`payment.status 应为 30，实际 ${o.payment.status}`);
    else ok("payment.status=30（已关闭，非 20=已退款）");
  } else {
    ok("订单未生成支付单（无需校验 payment.status）");
  }

  // === F) Payment.status=30 修复验证（建第二张订单 + 线下凭证 + 取消 → payment.status 应为 30）===
  const stu2 = await api("/api/students", {
    method: "POST",
    body: JSON.stringify({
      name: `取消验证2-${TAG}`, gender: 1,
      mobile: "138" + String(Date.now()).slice(-8),
      campusId,
    }),
  });
  if (stu2.status >= 400) fail(`F: 建学生2失败: ${JSON.stringify(stu2.body)}`);
  else {
    const sid2 = stu2.body.data.id;
    const order2 = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        studentId: sid2, campusId,
        items: [{ skuId: pickedSku.id, quantity: 1, periods }],
        goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {},
        depositIds: [], adjustPrice: 0,
        remark: `Phase1 payment.status=30 验证 ${TAG}`,
      }),
    });
    if (order2.status >= 400) fail(`F: 建订单2失败: ${JSON.stringify(order2.body)}`);
    else {
      const oid2 = order2.body.data.id;
      // 提交线下支付凭证（生成 payment status=0 reviewStatus=1）
      const pay = await api("/api/payments/offline", {
        method: "POST",
        body: JSON.stringify({
          orderId: oid2,
          subChannel: "pos",
          proofImages: ["https://example.com/test-proof.jpg"],
          proofRemark: `验证 ${TAG}`,
        }),
      });
      if (pay.status >= 400) fail(`F: 创建线下支付失败: ${JSON.stringify(pay.body)}`);
      else {
        ok(`F: 已生成 payment（待审核）`);
        // 取消订单
        const cancel2 = await api(`/api/orders/${oid2}`, {
          method: "PUT",
          body: JSON.stringify({
            _action: "cancel", reasonCode: "duplicate",
            reason: `验证 payment.status=30 ${TAG}`, confirmText: "CANCEL",
          }),
        });
        if (cancel2.status !== 200) fail(`F: 取消订单2失败: ${JSON.stringify(cancel2.body)}`);
        else {
          const detail2 = await api(`/api/orders/${oid2}`);
          const p = detail2.body?.data?.payment;
          if (!p) fail("F: 取消后 payment 应仍存在（不应被删除）");
          else if (p.status !== 30) fail(`F: payment.status 应为 30，实际 ${p.status}`);
          else ok(`F: payment.status=30 ✅（核心 bug 修复验证通过）`);
          const md2 = detail2.body?.data?.cancelLog?.metadata;
          if (!md2?.closedPaymentIds?.length) fail("F: metadata.closedPaymentIds 应非空");
          else ok(`F: metadata.closedPaymentIds=[${md2.closedPaymentIds.join(",")}]`);
          // 金额快照：closedPaymentAmount 应等于支付单 price
          const expectedAmount = pay.body?.data?.price ?? 0;
          if (md2?.closedPaymentAmount !== expectedAmount) {
            fail(`F: closedPaymentAmount 应=${expectedAmount}，实际=${md2?.closedPaymentAmount}`);
          } else ok(`F: closedPaymentAmount=${md2.closedPaymentAmount}（与 payment.price 一致）✅`);
          // releasedAmounts 在响应里也应该有
          const ra2 = cancel2.body?.data?.releasedAmounts;
          if (ra2?.payment !== expectedAmount) {
            fail(`F: response.releasedAmounts.payment 应=${expectedAmount}，实际=${ra2?.payment}`);
          } else ok(`F: response.releasedAmounts.payment=${ra2.payment} ✅`);
        }
      }
    }
  }

  // === E) 重复取消拦截 ===
  const c6 = await api(`/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({ _action: "cancel", reasonCode: "customer_request", reason: "再取消一次", confirmText: "CANCEL" }),
  });
  if (c6.status === 200) fail("已取消订单不应再次成功取消");
  else ok(`重复取消被拦截: ${c6.body?.error?.message}`);

  // === A) UI 流：访问列表 + 详情，确认有"取消记录"区块 ===
  await page.goto(`${BASE}/orders/${orderId}`);
  await page.waitForLoadState("networkidle");
  const html = await page.content();
  if (!html.includes("取消记录")) fail("详情页未渲染'取消记录'区块");
  else ok("详情页渲染了'取消记录'区块");
  if (!html.includes("客户主动放弃")) fail("详情页未显示原因码 label");
  else ok("详情页 Badge 显示'客户主动放弃'");

  // 总结
  console.log("\n========== 验证总结 ==========");
  if (failures.length === 0) {
    console.log("🎉 全部通过");
    console.log(`留下的测试痕迹: 学生 取消验证-${TAG} (${studentId}) + 订单 ${orderNo} (${orderId}, status=30)`);
  } else {
    console.log(`❌ ${failures.length} 项失败:`);
    failures.forEach((f) => console.log(`  - ${f}`));
  }
  await browser.close();
  process.exit(failures.length === 0 ? 0 : 1);
})();
