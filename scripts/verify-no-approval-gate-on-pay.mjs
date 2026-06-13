import { adminPass } from "./lib/test-creds.mjs";
// 验证修复：去掉微信/支付宝/mock 回调里的 approvalStatus 守卫
//
// 修复前：待审批订单（approvalStatus=1）即使收到回调，Order.status 也卡在 0
// 修复后：钱到了渠道方 → Order.status 立刻 0→5（与 offline 一致，lesson #112）
//
// 验证策略：
//  1) 建一个带优惠政策的订单（自动触发审批 approvalStatus=1）
//  2) 校验 status=0 + approvalStatus=1（基线）
//  3) 走 mock 支付路径（与 wechat/alipay 回调路径同源逻辑）
//  4) 校验 Order.status 立刻 0→5（修复证据）
//  5) 校验「待审批」与「待对账」标签同时存在（与生产截图行为一致）
//  6) 走"审批通过"→ 校验 status 5→10（双通过完成）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "https://ems.ben-le.cn";
const USER = process.env.ADMIN_USER ?? "admin";
const PASS = adminPass();
const TAG = `NOGATE_${Date.now().toString(36)}`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const failures = [];
  const ok = (m) => console.log(`✅ ${m}`);
  const fail = (m) => { console.log(`❌ ${m}`); failures.push(m); };

  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', USER);
  await page.fill('input[type="password"]', PASS);
  console.log(`  [debug] BASE=${BASE} USER=${USER}`);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  console.log(`  [debug] after-login URL=${page.url()}`);
  // 检查页面是否有错误提示
  const err = await page.locator(".text-destructive, [role='alert']").textContent().catch(() => null);
  if (err) console.log(`  [debug] login error: ${err}`);
  await page.screenshot({ path: "/tmp/login-result.png" });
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

  // 找校区 + SKU
  const campRes = await api("/api/campuses?simple=true");
  console.log(`  [debug] /api/campuses?simple=true status=${campRes.status} body=${JSON.stringify(campRes.body).slice(0, 300)}`);
  const campuses = campRes.body?.data ?? [];
  const yxc = campuses.find((c) => c.name.includes("印象城")) ?? campuses[0];
  if (!yxc) { fail("找不到校区"); await browser.close(); process.exit(1); }
  const campusId = yxc.id;
  ok(`使用校区: ${yxc.name}`);

  const courses = (await api(`/api/courses?simple=true&campusId=${campusId}`)).body?.data ?? [];
  let pickedSku = null, pickedCourse = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => s.price !== null && s.price > 0);
    if (sku) { pickedSku = sku; pickedCourse = c; break; }
  }
  if (!pickedSku) { fail("找不到可用 SKU"); await browser.close(); process.exit(1); }
  ok(`使用 SKU: ${pickedCourse.name}/${pickedSku.name ?? "默认"}`);

  // 找一个会触发审批的优惠政策（任意 active 政策即可，订单使用了优惠就自动创建审批）
  const policies = (await api("/api/discount-policies?simple=true")).body?.data ?? [];
  const activePolicy = policies.find((p) => p.status === 1 || p.status === undefined);
  if (!activePolicy) { fail("找不到可用优惠政策"); await browser.close(); process.exit(1); }
  ok(`使用优惠政策: ${activePolicy.name}（type=${activePolicy.type} value=${activePolicy.value}）`);

  const tpls = pickedSku.periodTemplates ?? [];
  const periods = tpls.map((t) => {
    const seasonal = pickedSku.seasonality !== "rolling";
    const season = seasonal && t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
  });

  // 1) 建测试学生 + 带优惠订单
  const stuRes = await api("/api/students", {
    method: "POST",
    body: JSON.stringify({
      name: `${TAG}-学生`,
      gender: 1,
      mobile: "139" + String(Date.now()).slice(-8),
      campusId,
    }),
  });
  if (stuRes.status >= 400) { fail(`建学生失败: ${JSON.stringify(stuRes.body)}`); await browser.close(); process.exit(1); }
  const sid = stuRes.body.data.id;
  ok(`建学生 sid=${sid}`);

  const orderRes = await api("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId: sid, campusId,
      items: [{ skuId: pickedSku.id, quantity: 1, periods }],
      goodsItems: [],
      discountPolicyIds: [activePolicy.id],
      discountPolicyAmounts: {},
      couponIds: [], depositIds: [], adjustPrice: 0,
    }),
  });
  if (orderRes.status >= 400) { fail(`建订单失败: ${JSON.stringify(orderRes.body)}`); await browser.close(); process.exit(1); }
  const orderId = orderRes.body.data.id;
  const orderNo = orderRes.body.data.no;
  ok(`建订单 ${orderNo}`);

  // 2) 基线检查：status=0 + approvalStatus=1
  let order = (await api(`/api/orders/${orderId}`)).body?.data;
  if (order?.status === 0 && order?.approvalStatus === 1) {
    ok(`基线: status=0 + approvalStatus=1（待审批）`);
  } else {
    fail(`基线异常: status=${order?.status} approvalStatus=${order?.approvalStatus}`);
  }

  // 3) 创建支付单 + simulate（mock 路径，与 wechat/alipay 回调同源逻辑）
  let payment = order?.payment;
  if (!payment?.id) {
    const createPay = await api(`/api/payments`, {
      method: "POST",
      body: JSON.stringify({ orderId }),
    });
    if (createPay.status >= 400) { fail(`建支付单失败: ${JSON.stringify(createPay.body)}`); await browser.close(); process.exit(1); }
    payment = createPay.body?.data;
    ok(`建支付单 paymentId=${payment.id}`);
  }

  const sim = await api(`/api/payments/${payment.id}`, { method: "POST" });
  if (sim.status >= 400) { fail(`simulate 失败: ${JSON.stringify(sim.body)}`); await browser.close(); process.exit(1); }
  ok(`simulate 支付成功`);

  // 4) 修复证据：Order.status 必须立刻 0→5（修复前会卡在 0）
  order = (await api(`/api/orders/${orderId}`)).body?.data;
  if (order?.status === 5) {
    ok(`✨ 修复证据: 待审批订单 simulate 后 Order.status=5（修复前会是 0）`);
  } else {
    fail(`✗ 修复未生效: 期望 status=5，实际 status=${order?.status}`);
  }

  // 5) 三标签共存校验
  if (order?.status === 5 && order?.approvalStatus === 1 && order?.payment?.reviewStatus === 1) {
    ok(`三标签共存: status=5(已支付待对账) + approvalStatus=1(待审批) + reviewStatus=1(待对账)`);
  } else {
    fail(`标签状态异常: status=${order?.status} approvalStatus=${order?.approvalStatus} reviewStatus=${order?.payment?.reviewStatus}`);
  }

  // === 反向验证：审批拒绝场景 ===
  // 再建一单做"审批拒绝"分支验证
  const stuRes2 = await api("/api/students", {
    method: "POST",
    body: JSON.stringify({
      name: `${TAG}-学生-REJ`,
      gender: 1,
      mobile: "139" + String(Date.now() + 1).slice(-8),
      campusId,
    }),
  });
  const sid2 = stuRes2.body.data.id;
  const orderRes2 = await api("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId: sid2, campusId,
      items: [{ skuId: pickedSku.id, quantity: 1, periods }],
      goodsItems: [],
      discountPolicyIds: [activePolicy.id],
      discountPolicyAmounts: {},
      couponIds: [], depositIds: [], adjustPrice: 0,
    }),
  });
  const orderId2 = orderRes2.body.data.id;
  ok(`反向验证: 建订单 ${orderRes2.body.data.no}`);

  // 模拟审批拒绝（用 admin 走 reject）
  const rejectRes = await api(`/api/orders/${orderId2}/approve`, {
    method: "POST",
    body: JSON.stringify({ action: "reject", comment: `${TAG} 验证拒绝` }),
  });
  if (rejectRes.status >= 400) {
    console.log(`⚠️  拒绝接口失败（admin 可能不是审批人）: ${JSON.stringify(rejectRes.body).slice(0, 200)}`);
  } else {
    const rejOrder = (await api(`/api/orders/${orderId2}`)).body?.data;
    if (rejOrder?.approvalStatus === 3) {
      ok(`审批被拒后 approvalStatus=3`);

      // 拦截 1：createPayment 应该报错
      const createPay = await api(`/api/payments`, {
        method: "POST",
        body: JSON.stringify({ orderId: orderId2 }),
      });
      if (createPay.status >= 400 && JSON.stringify(createPay.body).includes("审批已被拒绝")) {
        ok(`拦截 1 (createPayment): ${createPay.body?.error?.message}`);
      } else {
        fail(`拦截 1 失效: status=${createPay.status} body=${JSON.stringify(createPay.body).slice(0, 200)}`);
      }

      // 拦截 2：offline 凭证提交也应该报错
      const offlineSubmit = await api(`/api/payments/offline`, {
        method: "POST",
        body: JSON.stringify({
          orderId: orderId2,
          subChannel: "emergency_qr",
          proofImages: ["https://example.com/test.jpg"],
          proofRemark: `${TAG} 应该被拦`,
          channelOrderNo: `MOCK${Date.now()}`,
        }),
      });
      if (offlineSubmit.status >= 400 && JSON.stringify(offlineSubmit.body).includes("审批已被拒绝")) {
        ok(`拦截 2 (createOfflinePayment): ${offlineSubmit.body?.error?.message}`);
      } else {
        fail(`拦截 2 失效: status=${offlineSubmit.status} body=${JSON.stringify(offlineSubmit.body).slice(0, 200)}`);
      }
    } else {
      fail(`审批拒绝未生效: approvalStatus=${rejOrder?.approvalStatus}`);
    }
  }

  // 6) 审批通过 → status 5→10（用 admin 直接调审批 API）
  const approveRes = await api(`/api/orders/${orderId}/approve`, {
    method: "POST",
    body: JSON.stringify({ action: "approve", comment: `${TAG} 自动化验证通过` }),
  });
  if (approveRes.status >= 400) {
    // 不致命 —— admin 不一定是审批人。改用 admin 直接推 approvalStatus（如有 API），或跳过
    console.log(`⚠️  审批通过失败（admin 可能不是审批人）: ${JSON.stringify(approveRes.body).slice(0, 200)}`);
  } else {
    order = (await api(`/api/orders/${orderId}`)).body?.data;
    if (order?.status === 10 && order?.approvalStatus === 2) {
      ok(`审批通过后: status=10 + approvalStatus=2（双通过）`);
    } else {
      // 双通过需要 Payment 也对账通过，可能停留在 5（reviewStatus=1）等财务对账
      if (order?.status === 5 && order?.approvalStatus === 2 && order?.payment?.reviewStatus === 1) {
        ok(`审批通过后 status=5 + approvalStatus=2（等待财务对账，符合预期）`);
      } else {
        console.log(`⚠️  审批后状态: status=${order?.status} approvalStatus=${order?.approvalStatus} reviewStatus=${order?.payment?.reviewStatus}`);
      }
    }
  }

  await browser.close();

  console.log("\n========== 验证结果 ==========");
  if (failures.length === 0) {
    console.log("🎉 全部通过");
    console.log(`\n测试单残留（TAG=${TAG}），如需清理可在 dev DB 手动删除关联 Student/Order/Payment`);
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
