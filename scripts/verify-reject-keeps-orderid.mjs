// 验证：财务拒绝凭证后 Payment 仍可见 + 销售重提交后旧 Payment 解绑保留作审计
//
// 场景：
//   A) admin 建订单 + 提交凭证 → payment#1 在财务列表（待审核）
//   B) 财务拒绝凭证 → payment#1 仍在列表（已关闭+对账异常）+ Order.status=5→0
//      关键：payment#1.orderId 必须仍指向 order（不再被 reject 解绑）
//   C) 销售重新提交凭证 → payment#2 创建 + payment#1 被解绑（orderId=null，保留作 audit）
//      关键：payment#2.orderId=order；payment#1 在 DB 但 orderId=null
//   D) 财务列表此时看到的是 payment#2（活动），payment#1 因 orderId=null 不再出现

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const TAG = `RJK_${Date.now().toString(36)}`;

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

  const campuses = (await api(page, "/api/campuses?simple=true")).body?.data ?? [];
  const yxc = campuses.find((c) => c.name.includes("印象城"));
  if (!yxc) { fail("找不到印象城"); await browser.close(); process.exit(1); }
  const campusId = yxc.id;

  const courses = (await api(page, `/api/courses?simple=true&campusId=${campusId}`)).body?.data ?? [];
  let pickedSku = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => s.price !== null);
    if (sku) { pickedSku = sku; break; }
  }
  if (!pickedSku) { fail("找不到 SKU"); await browser.close(); process.exit(1); }
  const tpls = pickedSku.periodTemplates ?? [];
  const periods = tpls.map((t) => {
    const seasonal = pickedSku.seasonality !== "rolling";
    const season = seasonal && t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
  });

  // ===== A) 建订单 + 提交凭证 =====
  const stu = await api(page, "/api/students", {
    method: "POST",
    body: JSON.stringify({ name: `${TAG}-stu`, gender: 1, mobile: "139" + String(Date.now()).slice(-8), campusId }),
  });
  const studentId = stu.body.data.id;
  const orderRes = await api(page, "/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId, campusId,
      items: [{ skuId: pickedSku.id, quantity: 1, periods }],
      goodsItems: [], discountPolicyIds: [], discountPolicyAmounts: {},
      couponIds: [], depositIds: [], adjustPrice: 0,
    }),
  });
  const orderId = orderRes.body.data.id;
  const orderNo = orderRes.body.data.no;
  ok(`A: 建订单 ${orderNo}`);

  await api(page, "/api/payments/offline", {
    method: "POST",
    body: JSON.stringify({
      orderId, subChannel: "emergency_qr",
      proofImages: ["https://example.com/v1.jpg"], proofRemark: `${TAG}-v1`,
    }),
  });
  const detail1 = (await api(page, `/api/orders/${orderId}`)).body?.data;
  const payment1Id = detail1?.payment?.id;
  if (payment1Id) ok(`A: 提交凭证 payment#1 ${payment1Id.slice(0, 8)}... (status=${detail1.payment.status})`);
  else { fail("提交凭证失败"); await browser.close(); process.exit(1); }

  // 财务列表此时应能看到这单（reviewStatus=1）
  const list1 = await api(page, `/api/payments?reviewStatus=1&page=1&pageSize=5&campusId=${campusId}`);
  const found1 = list1.body?.data?.find((p) => p.id === payment1Id);
  if (found1) ok("A: 财务列表（reviewStatus=1）能看到 payment#1 待审核");
  else fail("A: 财务列表看不到刚提交的 payment#1");

  // ===== B) 财务拒绝 → payment#1 仍能在列表看到 =====
  const reject = await api(page, `/api/payments/${payment1Id}/review`, {
    method: "POST",
    body: JSON.stringify({ reviewStatus: 3, reviewComment: `${TAG} 测试拒绝（凭证不清）` }),
  });
  if (reject.status >= 400) { fail(`拒绝失败: ${JSON.stringify(reject.body)}`); }
  else ok("B: 财务已拒绝 payment#1");

  // 关键：拒绝后 payment#1 应保留 orderId
  const detail2 = (await api(page, `/api/orders/${orderId}`)).body?.data;
  if (detail2?.status === 0) ok("B: 订单 status 5→0");
  else fail(`B: 订单 status=${detail2?.status}（期望 0）`);

  // 关键：列表按 reviewStatus=3 应能找到 payment#1（验证 orderId 仍关联）
  const list2 = await api(page, `/api/payments?reviewStatus=3&page=1&pageSize=10&campusId=${campusId}`);
  const found2 = list2.body?.data?.find((p) => p.id === payment1Id);
  if (found2) ok(`B: 财务列表（reviewStatus=3）能看到被拒的 payment#1（orderId 保留）`);
  else fail(`B: ❌ 财务列表看不到被拒的 payment#1（orderId 可能被错误解绑了）`);

  // 验证 payment#1 的 status/reviewStatus
  if (found2?.status === 30 && found2?.reviewStatus === 3) ok("B: payment#1 status=30 + reviewStatus=3");
  else fail(`B: payment#1 status=${found2?.status} reviewStatus=${found2?.reviewStatus}`);

  // ===== C) 销售重新提交凭证 → payment#2 创建 + payment#1 解绑 =====
  await api(page, "/api/payments/offline", {
    method: "POST",
    body: JSON.stringify({
      orderId, subChannel: "pos",
      proofImages: ["https://example.com/v2.jpg"], proofRemark: `${TAG}-v2`,
    }),
  });
  const detail3 = (await api(page, `/api/orders/${orderId}`)).body?.data;
  const payment2Id = detail3?.payment?.id;
  if (payment2Id && payment2Id !== payment1Id) ok(`C: 重新提交 payment#2 ${payment2Id.slice(0, 8)}... (与 payment#1 不同)`);
  else fail(`C: 重新提交后 payment id 异常: payment2Id=${payment2Id}, payment1Id=${payment1Id}`);

  if (detail3?.status === 5) ok("C: 订单回到 status=5");
  else fail(`C: 订单 status=${detail3?.status}（期望 5）`);

  // ===== D) 列表应仅看到 payment#2，payment#1 因 orderId=null 不再出现 =====
  const list3 = await api(page, `/api/payments?reviewStatus=1&page=1&pageSize=5&campusId=${campusId}`);
  const found3a = list3.body?.data?.find((p) => p.id === payment2Id);
  if (found3a) ok(`D: 财务列表（reviewStatus=1）能看到当前活动 payment#2`);
  else fail(`D: 财务列表看不到 payment#2（应当能看）`);

  const list4 = await api(page, `/api/payments?reviewStatus=3&page=1&pageSize=20&campusId=${campusId}`);
  const found3b = list4.body?.data?.find((p) => p.id === payment1Id);
  if (!found3b) ok(`D: 财务列表（reviewStatus=3）已不显示 payment#1（orderId 解绑后保留作审计孤儿）`);
  else fail(`D: payment#1 不应再出现在校区过滤的列表（现在应已解绑 orderId）`);

  // ===== 清理 =====
  // payment#2 reviewStatus=1，先拒绝，再取消订单
  if (payment2Id) {
    await api(page, `/api/payments/${payment2Id}/review`, {
      method: "POST",
      body: JSON.stringify({ reviewStatus: 3, reviewComment: `${TAG} 清理` }),
    });
  }
  await api(page, `/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      _action: "cancel",
      reasonCode: "operational_void",
      reason: `${TAG} 自动化测试清理 - 凭证 reject 列表可见性验证`,
      confirmText: "CANCEL",
    }),
  });
  ok("清理: 订单已作废 + 取消");

  await browser.close();

  console.log("\n========== 拒绝凭证可见性验证 ==========");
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
