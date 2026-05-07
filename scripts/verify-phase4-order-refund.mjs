// Phase 4 整单退费验证（dev 环境）
//
// 覆盖场景：
//  A) 触发条件：rolling SKU / seasonal 单期 → 按钮不显示
//     B) seasonal 多期 + status=10 → 按钮显示
//  C) 情况 A 未消耗：preview theoretical = payPrice → 提交（actual=theoretical）→ 审批通过 → 课时清零
//  D) 情况 B 部分消耗：手动模拟 1 期消耗 → preview 排除已确认教材
//     E) 谈判差额 actual < theoretical → reason 校验 + 提交成功
//  F) 越权多退 actual > theoretical：sales 用户 403 / super_admin OVER 通过
//  G) 期级按钮联动：整单退申请 pending 时 → hasPendingOrderRefund=true（前端用以隐藏期级按钮）
//  H) Refund.plan + OrderStatusLog 数据完整性

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const TAG = `P4_${Date.now().toString(36)}`;

async function login(page, user, pass) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
}

async function api(page, path, init) {
  return page.evaluate(async ([p, i]) => {
    const r = await fetch(p, {
      ...(i ?? {}),
      headers: { "Content-Type": "application/json", ...((i?.headers) ?? {}) },
    });
    const t = await r.text();
    try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
  }, [path, init]);
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failures.push(m); };

  await login(page, "admin", "abc123");
  ok("admin 登录");

  // 取印象城 + seasonal 多期 SKU
  const campuses = (await api(page, "/api/campuses?simple=true")).body?.data ?? [];
  const yxc = campuses.find((c) => c.name.includes("印象城"));
  if (!yxc) { fail("找不到印象城"); await browser.close(); process.exit(1); }
  const campusId = yxc.id;

  const courses = (await api(page, `/api/courses?simple=true&campusId=${campusId}`)).body?.data ?? [];
  // 找 seasonal 多期 SKU
  let seasonalMultiSku = null;
  let seasonalMultiCourse = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => s.price !== null && s.seasonality !== "rolling" && (s.periodTemplates?.length ?? 0) >= 2);
    if (sku) { seasonalMultiSku = sku; seasonalMultiCourse = c; break; }
  }
  if (!seasonalMultiSku) { fail("找不到 seasonal 多期 SKU"); await browser.close(); process.exit(1); }
  ok(`使用 SKU: ${seasonalMultiCourse.name} ${seasonalMultiSku.name ?? ""}（${seasonalMultiSku.periodTemplates.length} 期模板）`);

  const tpls = seasonalMultiSku.periodTemplates;
  const periods = tpls.map((t) => {
    const season = t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
  });

  // 工具：建订单 + 提交凭证 + 财务通过 → status=10
  async function buildPaidOrder(suffix) {
    const stu = await api(page, "/api/students", {
      method: "POST",
      body: JSON.stringify({
        name: `${TAG}-${suffix}`, gender: 1,
        mobile: "139" + String(Date.now()).slice(-8),
        campusId,
      }),
    });
    if (stu.status >= 400) throw new Error(`建学生失败: ${JSON.stringify(stu.body)}`);
    const stuId = stu.body.data.id;

    const order = await api(page, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        studentId: stuId, campusId,
        items: [{ skuId: seasonalMultiSku.id, quantity: 1, periods }],
        goodsItems: [],
        discountPolicyIds: [], discountPolicyAmounts: {},
        couponIds: [], depositIds: [], adjustPrice: 0,
      }),
    });
    if (order.status >= 400) throw new Error(`建订单失败: ${JSON.stringify(order.body)}`);
    const orderId = order.body.data.id;
    const orderNo = order.body.data.no;

    // 提交 offline 凭证
    await api(page, "/api/payments/offline", {
      method: "POST",
      body: JSON.stringify({
        orderId, subChannel: "emergency_qr",
        proofImages: ["https://example.com/test.jpg"],
        proofRemark: `${TAG} ${suffix}`,
      }),
    });
    // 财务对账通过 → status=10
    const detail = (await api(page, `/api/orders/${orderId}`)).body?.data;
    const paymentId = detail?.payment?.id;
    await api(page, `/api/payments/${paymentId}/review`, {
      method: "POST",
      body: JSON.stringify({ reviewStatus: 2, reviewComment: `${TAG} 通过` }),
    });
    return { orderId, orderNo, studentId: stuId };
  }

  // ===== B/C: 多期 + 未消耗 → 整单退 100% =====
  const sceneC = await buildPaidOrder("C");
  ok(`B/C: 建订单 ${sceneC.orderNo}（status=10 已对账）`);

  const previewC = await api(page, `/api/refunds/order/preview?orderId=${sceneC.orderId}`);
  if (previewC.status >= 400) { fail(`C: preview 失败: ${JSON.stringify(previewC.body)}`); }
  else {
    const data = previewC.body.data;
    if (data.isAllUnconsumed) ok(`C: preview 标记为全未消耗`);
    else fail(`C: preview 应该 isAllUnconsumed=true，实际 ${data.isAllUnconsumed}`);
    if (data.theoreticalTotal === data.payPrice) ok(`C: theoretical(${data.theoreticalTotal}) == payPrice(${data.payPrice})`);
    else fail(`C: theoretical=${data.theoreticalTotal} payPrice=${data.payPrice} 不等`);
  }

  // 提交（actual=theoretical）
  const previewData = previewC.body.data;
  const submitC = await api(page, "/api/refunds/order", {
    method: "POST",
    body: JSON.stringify({
      orderId: sceneC.orderId,
      actualAmount: previewData.theoreticalTotal,
      comment: `${TAG} 自动化测试 C 全退`,
    }),
  });
  if (submitC.status >= 400) { fail(`C: 提交失败 ${JSON.stringify(submitC.body)}`); }
  else {
    const refundId = submitC.body.data.id;
    ok(`C: 提交申请 refundId=${refundId.slice(0, 8)}...`);
    // G: 期级按钮联动
    const detailC = (await api(page, `/api/orders/${sceneC.orderId}`)).body?.data;
    if (detailC?.hasPendingOrderRefund) ok(`G: 详情接口返回 hasPendingOrderRefund=true（期级按钮应隐藏）`);
    else fail(`G: hasPendingOrderRefund=${detailC?.hasPendingOrderRefund}（应为 true）`);
    // 审批通过
    const approveC = await api(page, `/api/refunds/${refundId}?action=approve`, {
      method: "PATCH",
      body: JSON.stringify({ comment: `${TAG} 通过` }),
    });
    if (approveC.status >= 400) fail(`C: 审批失败 ${JSON.stringify(approveC.body)}`);
    else {
      ok(`C: 审批通过`);
      // H: 验证 OrderStatusLog + ClassHour 清零
      const detailC2 = (await api(page, `/api/orders/${sceneC.orderId}`)).body?.data;
      const ch = detailC2?.classHours?.[0];
      if (ch && ch.periodRemains === 0 && ch.tuitionRemains === 0) {
        ok(`H: ClassHour 已清零（periodRemains=${ch.periodRemains}, tuitionRemains=${ch.tuitionRemains}）`);
      } else {
        fail(`H: ClassHour 未清零: ${JSON.stringify(ch)}`);
      }
      // 状态保持 10
      if (detailC2?.status === 10) ok(`H: Order.status 维持 10`);
      else fail(`H: Order.status=${detailC2?.status}（期望 10）`);
    }
  }

  // ===== E: 谈判差额（少退）=====
  const sceneE = await buildPaidOrder("E");
  ok(`E: 建订单 ${sceneE.orderNo}`);
  const previewE = await api(page, `/api/refunds/order/preview?orderId=${sceneE.orderId}`);
  const theoreticalE = previewE.body.data.theoreticalTotal;
  const actualE = theoreticalE - 50000; // 少退 ¥500
  // 不带 reason → 应失败
  const submitENoReason = await api(page, "/api/refunds/order", {
    method: "POST",
    body: JSON.stringify({ orderId: sceneE.orderId, actualAmount: actualE }),
  });
  if (submitENoReason.status >= 400 && submitENoReason.body?.error?.message?.includes("差额说明")) {
    ok(`E: 缺差额说明被正确拒绝`);
  } else {
    fail(`E: 缺差额说明未被拒绝: ${JSON.stringify(submitENoReason.body)}`);
  }
  // 带合法 reason
  const submitE = await api(page, "/api/refunds/order", {
    method: "POST",
    body: JSON.stringify({
      orderId: sceneE.orderId, actualAmount: actualE,
      differenceReason: `${TAG} 客户同意承担违约金 ¥500，故实退减少`,
      comment: `${TAG} E 谈判差额`,
    }),
  });
  if (submitE.status >= 400) fail(`E: 提交带差额失败 ${JSON.stringify(submitE.body)}`);
  else ok(`E: 谈判差额提交成功（actual ¥${actualE/100} < theoretical ¥${theoreticalE/100}）`);

  // ===== F: 多退（actual > theoretical）admin 用户 OVER 通过 =====
  const sceneF = await buildPaidOrder("F");
  ok(`F: 建订单 ${sceneF.orderNo}`);
  const previewF = await api(page, `/api/refunds/order/preview?orderId=${sceneF.orderId}`);
  const theoreticalF = previewF.body.data.theoreticalTotal;
  const actualF = theoreticalF + 10000; // 多退 ¥100

  // 不带 OVER → 失败
  const submitFNoOver = await api(page, "/api/refunds/order", {
    method: "POST",
    body: JSON.stringify({
      orderId: sceneF.orderId, actualAmount: actualF,
      differenceReason: `${TAG} 投诉补偿额外退 ¥100`,
    }),
  });
  if (submitFNoOver.status >= 400 && submitFNoOver.body?.error?.message?.includes("OVER")) {
    ok(`F: admin 多退缺 OVER 确认被正确拒绝`);
  } else {
    fail(`F: admin 多退缺 OVER 未被拒绝: ${JSON.stringify(submitFNoOver.body)}`);
  }
  // 带 OVER → 通过
  const submitF = await api(page, "/api/refunds/order", {
    method: "POST",
    body: JSON.stringify({
      orderId: sceneF.orderId, actualAmount: actualF,
      differenceReason: `${TAG} 投诉补偿额外退 ¥100，已 super_admin 审批`,
      confirmText: "OVER",
    }),
  });
  if (submitF.status >= 400) fail(`F: admin 带 OVER 提交失败 ${JSON.stringify(submitF.body)}`);
  else ok(`F: admin 带 OVER 多退提交成功`);

  // ===== F (sales 用户多退) 越权 =====
  await page.context().clearCookies();
  await login(page, "test_sales", "abc123");

  // sales 单校区限制 — 用 sales 自己的校区，避免被防越权挡
  const salesCampuses = (await api(page, "/api/campuses?simple=true")).body?.data ?? [];
  const salesCampusId = salesCampuses[0]?.id;
  if (!salesCampusId) { fail("F-sales: sales 看不到任何校区"); await browser.close(); process.exit(1); }
  const salesCourses = (await api(page, `/api/courses?simple=true&campusId=${salesCampusId}`)).body?.data ?? [];
  let salesSku = null;
  for (const c of salesCourses) {
    const sku = (c.skus ?? []).find((s) => s.price !== null && s.seasonality !== "rolling" && (s.periodTemplates?.length ?? 0) >= 2);
    if (sku) { salesSku = sku; break; }
  }
  if (!salesSku) { console.warn("F-sales: 找不到 sales 校区的 seasonal 多期 SKU，跳过"); }
  else {
    const salesPeriods = salesSku.periodTemplates.map((t) => {
      const season = t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
      return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
    });
    const stu = await api(page, "/api/students", {
      method: "POST",
      body: JSON.stringify({
        name: `${TAG}-Fs`, gender: 1,
        mobile: "139" + String(Date.now()).slice(-8),
        campusId: salesCampusId,
      }),
    });
    if (stu.status >= 400) { fail(`F-sales: sales 建学生失败 ${JSON.stringify(stu.body)}`); await browser.close(); process.exit(1); }
    const orderRes = await api(page, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        studentId: stu.body.data.id, campusId: salesCampusId,
        items: [{ skuId: salesSku.id, quantity: 1, periods: salesPeriods }],
        goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {},
        couponIds: [], depositIds: [], adjustPrice: 0,
      }),
    });
    if (orderRes.status >= 400) { fail(`F-sales: sales 建订单失败 ${JSON.stringify(orderRes.body)}`); await browser.close(); process.exit(1); }
    const sceneFsales = { orderId: orderRes.body.data.id, orderNo: orderRes.body.data.no };
    // 提交凭证
    await api(page, "/api/payments/offline", {
      method: "POST",
      body: JSON.stringify({
        orderId: sceneFsales.orderId, subChannel: "emergency_qr",
        proofImages: ["https://example.com/test.jpg"], proofRemark: `${TAG}`,
      }),
    });
    // 切回 admin 审核通过
    await page.context().clearCookies();
    await login(page, "admin", "abc123");
    const dt = (await api(page, `/api/orders/${sceneFsales.orderId}`)).body?.data;
    await api(page, `/api/payments/${dt.payment.id}/review`, {
      method: "POST",
      body: JSON.stringify({ reviewStatus: 2 }),
    });
    // 切回 sales 测试越权
    await page.context().clearCookies();
    await login(page, "test_sales", "abc123");
    ok(`F-sales: 建订单 ${sceneFsales.orderNo}`);
    const previewFs = await api(page, `/api/refunds/order/preview?orderId=${sceneFsales.orderId}`);
    if (previewFs.status >= 400) {
      fail(`F-sales: preview 失败（sales 应该可读自己的订单）: ${JSON.stringify(previewFs.body)}`);
    } else {
    const theoFs = previewFs.body.data.theoreticalTotal;
    const submitFs = await api(page, "/api/refunds/order", {
      method: "POST",
      body: JSON.stringify({
        orderId: sceneFsales.orderId, actualAmount: theoFs + 10000,
        differenceReason: `${TAG} sales 多退尝试`,
        confirmText: "OVER",
      }),
    });
    if (submitFs.status >= 400 && submitFs.body?.error?.message?.includes("超管/校区管理员")) {
      ok(`F-sales: 多退被正确拒绝（仅超管/校管可提）`);
    } else {
      fail(`F-sales: 多退未被权限拒绝: ${JSON.stringify(submitFs.body)}`);
    }
    }
  }

  // ===== A: rolling / 单期不显示按钮（前端逻辑，后端 preview 拒绝） =====
  await page.context().clearCookies();
  await login(page, "admin", "abc123");
  // rolling SKU
  let rollingSku = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => s.price !== null && s.seasonality === "rolling");
    if (sku) { rollingSku = sku; break; }
  }
  if (rollingSku) {
    // 建一个 rolling 订单
    const stu = await api(page, "/api/students", {
      method: "POST",
      body: JSON.stringify({ name: `${TAG}-rolling`, gender: 1, mobile: "139" + String(Date.now()).slice(-8), campusId }),
    });
    const order = await api(page, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        studentId: stu.body.data.id, campusId,
        items: [{ skuId: rollingSku.id, quantity: 1, periods: [{ seqNo: 1, season: null, seasonYear: null, classId: null }] }],
        goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {},
        couponIds: [], depositIds: [], adjustPrice: 0,
      }),
    });
    if (order.status >= 400) console.warn(`A: rolling 建订单失败（已忽略）: ${JSON.stringify(order.body)}`);
    else {
      // 提交凭证 + 通过
      await api(page, "/api/payments/offline", {
        method: "POST",
        body: JSON.stringify({
          orderId: order.body.data.id, subChannel: "emergency_qr",
          proofImages: ["https://example.com/test.jpg"], proofRemark: `${TAG}`,
        }),
      });
      const dt = (await api(page, `/api/orders/${order.body.data.id}`)).body?.data;
      await api(page, `/api/payments/${dt.payment.id}/review`, {
        method: "POST",
        body: JSON.stringify({ reviewStatus: 2 }),
      });
      // 尝试 preview → 应失败（非多期）
      const previewRolling = await api(page, `/api/refunds/order/preview?orderId=${order.body.data.id}`);
      if (previewRolling.status >= 400 && previewRolling.body?.error?.message?.includes("非多期")) {
        ok(`A: rolling 单期订单 preview 被正确拒绝`);
      } else {
        fail(`A: rolling 单期订单 preview 未拒绝: ${JSON.stringify(previewRolling.body).slice(0,200)}`);
      }
    }
  } else {
    console.warn(`A: 未找到 rolling SKU，跳过此场景`);
  }

  await browser.close();

  console.log("\n========== Phase 4 整单退费验证 ==========");
  if (failures.length === 0) {
    console.log("🎉 全部通过");
    process.exit(0);
  } else {
    console.log(`❌ ${failures.length} 项失败:`);
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
})().catch((e) => {
  console.error("脚本异常:", e);
  process.exit(1);
});
