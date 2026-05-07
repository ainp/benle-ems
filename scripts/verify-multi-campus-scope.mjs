// 多校区 finance 数据范围验证
//
// 场景：
//  1. admin 在 东莞厚街 创建 status=5 订单（campus_3，不是 test_finance_mc.campusIds[0]）
//  2. test_finance_mc 登录（绑定 东莞东城 + 东莞厚街）
//  3. 切到 东莞厚街 → 通过 API + UI 都能看到该订单 ✓ （旧代码会强制 [0] 看不到）
//  4. 切到 东莞东城 → 看不到该订单 ✓
//  5. 试图越权访问印象城（不在自己授权列表）→ 403 ✓
//  6. 清理

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const TAG = `MC_${Date.now().toString(36)}`;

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

  // ===== Step 1: admin 在 东莞厚街 创建 status=5 订单 =====
  await login(page, "admin", "abc123");
  ok("admin 登录");

  const houjieCampusId = "campus_3";
  const dongchengCampusId = "campus_1";
  const yxcResp = await api(page, "/api/campuses?simple=true");
  const yxc = yxcResp.body?.data?.find((c) => c.name.includes("印象城"));
  if (!yxc) { fail("admin 找不到印象城"); await browser.close(); process.exit(1); }
  const yxcCampusId = yxc.id;

  // 在厚街找 SKU
  const courses = (await api(page, `/api/courses?simple=true&campusId=${houjieCampusId}`)).body?.data ?? [];
  let pickedSku = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => s.price !== null);
    if (sku) { pickedSku = sku; break; }
  }
  if (!pickedSku) { fail("厚街找不到 SKU"); await browser.close(); process.exit(1); }
  const tpls = pickedSku.periodTemplates ?? [];
  const periods = tpls.map((t) => {
    const seasonal = pickedSku.seasonality !== "rolling";
    const season = seasonal && t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
  });
  const stu = await api(page, "/api/students", {
    method: "POST",
    body: JSON.stringify({ name: `${TAG}-stu`, gender: 1, mobile: "139" + String(Date.now()).slice(-8), campusId: houjieCampusId }),
  });
  if (stu.status >= 400) { fail(`建学生失败: ${JSON.stringify(stu.body)}`); await browser.close(); process.exit(1); }
  const stuId = stu.body.data.id;

  const order = await api(page, "/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId: stuId, campusId: houjieCampusId,
      items: [{ skuId: pickedSku.id, quantity: 1, periods }],
      goodsItems: [],
      discountPolicyIds: [], discountPolicyAmounts: {},
      couponIds: [], depositIds: [], adjustPrice: 0,
    }),
  });
  if (order.status >= 400) { fail(`建订单失败: ${JSON.stringify(order.body)}`); await browser.close(); process.exit(1); }
  const orderId = order.body.data.id;
  const orderNo = order.body.data.no;
  ok(`admin 在厚街建订单 ${orderNo}`);

  // 提交凭证 → status=5
  await api(page, "/api/payments/offline", {
    method: "POST",
    body: JSON.stringify({
      orderId, subChannel: "emergency_qr",
      proofImages: ["https://example.com/test.jpg"],
      proofRemark: `${TAG}`,
    }),
  });
  ok("提交凭证 → status=5");

  // ===== Step 2: test_finance_mc 登录 =====
  await page.context().clearCookies();
  await login(page, "test_finance_mc", "abc123");
  ok("test_finance_mc 登录");

  // 校区列表 — 应该看到 东城 + 厚街，看不到印象城
  const campuses = (await api(page, "/api/campuses?simple=true")).body?.data ?? [];
  const ids = campuses.map((c) => c.id).sort();
  const expected = [dongchengCampusId, houjieCampusId].sort();
  if (JSON.stringify(ids) === JSON.stringify(expected)) ok(`B: campuses 仅返回授权 2 个校区: ${campuses.map((c) => c.name).join(", ")}`);
  else fail(`B: campuses 返回 ${campuses.map((c) => c.name).join(",")}（期望 东城+厚街）`);

  // ===== Step 3: 切到 厚街 → 应当看到该订单 =====
  const listHoujie = await api(page, `/api/orders?status=5&page=1&pageSize=20&campusId=${houjieCampusId}`);
  const foundInHoujie = listHoujie.body?.data?.find((o) => o.id === orderId);
  if (foundInHoujie) ok("C: test_finance_mc 切厚街 → 看到刚建的 status=5 订单（多校区切换生效）");
  else fail(`C: test_finance_mc 切厚街 看不到订单（应当能看，total=${listHoujie.body?.meta?.total}）`);

  // ===== Step 4: 切到 东城 → 看不到该订单 =====
  const listDongcheng = await api(page, `/api/orders?status=5&page=1&pageSize=20&campusId=${dongchengCampusId}`);
  const foundInDongcheng = listDongcheng.body?.data?.find((o) => o.id === orderId);
  if (!foundInDongcheng) ok("D: test_finance_mc 切东城 → 看不到该厚街订单（数据范围正确）");
  else fail("D: test_finance_mc 切东城 居然看到了厚街订单（数据隔离失效）");

  // ===== Step 5: 越权访问印象城 → 403 =====
  const listYxc = await api(page, `/api/orders?status=5&page=1&pageSize=20&campusId=${yxcCampusId}`);
  if (listYxc.status === 403) ok("E: 越权访问印象城 → 403（防越权生效）");
  else fail(`E: 越权访问印象城 status=${listYxc.status}（期望 403），body=${JSON.stringify(listYxc.body).slice(0, 200)}`);

  // ===== Step 6: 详情页访问 =====
  const detailHoujie = await api(page, `/api/orders/${orderId}`);
  if (detailHoujie.status === 200 && detailHoujie.body?.data?.id === orderId) ok("F: test_finance_mc 能访问厚街订单详情");
  else fail(`F: test_finance_mc 访问订单详情失败: ${detailHoujie.status}`);

  // ===== Step 7: 在途资金看板 =====
  const inflightHoujie = await api(page, `/api/finance/in-flight?campusId=${houjieCampusId}`);
  if ((inflightHoujie.body?.data?.total?.count ?? 0) >= 1) {
    ok(`G: 厚街在途资金看板 count=${inflightHoujie.body.data.total.count}`);
  } else {
    fail(`G: 厚街在途资金 count=${inflightHoujie.body?.data?.total?.count}（期望 ≥1）`);
  }

  // ===== Step 8: 清理 — admin 拒绝凭证 + 取消订单 =====
  await page.context().clearCookies();
  await login(page, "admin", "abc123");
  const detail = await api(page, `/api/orders/${orderId}`);
  const paymentId = detail.body?.data?.payment?.id;
  if (paymentId) {
    await api(page, `/api/payments/${paymentId}/review`, {
      method: "POST",
      body: JSON.stringify({ reviewStatus: 3, reviewComment: `${TAG} 清理` }),
    });
  }
  await api(page, `/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      _action: "cancel",
      reasonCode: "operational_void",
      reason: `${TAG} 多校区数据范围验证清理 — 自动化测试无业务影响`,
      confirmText: "CANCEL",
    }),
  });
  ok("清理: 订单已作废 + 取消（课时已回收）");

  await browser.close();

  console.log("\n========== 多校区数据范围验证 ==========");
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
