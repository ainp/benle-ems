// Phase 3 UX bug 修复验证：status=5 详情页"前往财务对账"按钮按角色显示
//
// 场景：
//  A) admin（super_admin，有 finance:read）→ 应当看到"前往财务对账"按钮
//  B) test_sales（销售，无 finance 权限）→ 不应看到"前往财务对账"按钮
//  - 但 banner + disabled 取消按钮仍正常显示（让销售知道当前等什么）

import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:20300";
const TAG = `P3UX_${Date.now().toString(36)}`;

async function login(page, user, pass) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/$|dashboard/, { timeout: 15000 }).catch(() => {});
}

async function logout(page) {
  // 通过清 cookie 退出（最快）
  await page.context().clearCookies();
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

  // ========== 阶段 1：admin 视角 ==========
  await login(page, "admin", "abc123");
  ok("admin 登录");

  // 找一个现成的 status=5 订单（dev 库里有 50 单，随便取一个印象城）
  const all = await api(page, "/api/campuses?simple=true");
  const yxc = all.body?.data?.find((c) => c.name.includes("印象城"));
  if (!yxc) { fail("找不到印象城"); await browser.close(); process.exit(1); }
  const list = await api(page, `/api/orders?status=5&page=1&pageSize=1&campusId=${yxc.id}`);
  const sample = list.body?.data?.[0];
  if (!sample) { fail("dev 找不到 status=5 样本订单"); await browser.close(); process.exit(1); }

  await page.goto(`${BASE}/orders/${sample.id}`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  const adminBtn = await page.locator('button:has-text("前往财务对账")').first().isVisible({ timeout: 3000 }).catch(() => false);
  if (adminBtn) ok("A: admin 视角 — 前往财务对账按钮可见 ✓");
  else fail("A: admin 视角 — 前往财务对账按钮应可见但不可见");

  // 等 banner 渲染完成后再匹配
  await page.waitForTimeout(500);
  const adminBannerText = await page.locator('text=客户已完成支付').first().textContent({ timeout: 5000 }).catch(() => "");
  if (adminBannerText.includes("如需作废") || adminBannerText.includes("如需退款")) {
    ok(`A: admin banner 完整文案 — ${adminBannerText.slice(0, 80)}...`);
  } else {
    fail(`A: admin banner 文案不正确: ${adminBannerText.slice(0, 200)}`);
  }

  // ========== 阶段 2：sales 视角 ==========
  await logout(page);
  await login(page, "test_sales", "abc123");
  ok("test_sales 登录");

  // sales 取自己能看到的第一个校区（sales 角色单校区限制）
  const all2 = await api(page, "/api/campuses?simple=true");
  const yxc2 = all2.body?.data?.[0];
  if (!yxc2) { fail(`sales 看不到任何校区: ${JSON.stringify(all2.body).slice(0, 200)}`); await browser.close(); process.exit(1); }
  console.log(`  sales 所属校区: ${yxc2.name}`);
  const courses = (await api(page, `/api/courses?simple=true&campusId=${yxc2.id}`)).body?.data ?? [];
  let pickedSku = null;
  for (const c of courses) {
    const sku = (c.skus ?? []).find((s) => s.price !== null);
    if (sku) { pickedSku = sku; break; }
  }
  if (!pickedSku) { fail("sales 找不到 SKU"); await browser.close(); process.exit(1); }

  const tpls = pickedSku.periodTemplates ?? [];
  const periods = tpls.map((t) => {
    const seasonal = pickedSku.seasonality !== "rolling";
    const season = seasonal && t.allowedSeasons ? String(t.allowedSeasons).split(",")[0] : null;
    return { seqNo: t.seqNo, season, seasonYear: season ? new Date().getFullYear() : null, classId: null };
  });

  // sales 建学生 + 订单
  const stu = await api(page, "/api/students", {
    method: "POST",
    body: JSON.stringify({ name: `${TAG}-stu`, gender: 1, mobile: "139" + String(Date.now()).slice(-8), campusId: yxc2.id }),
  });
  if (stu.status >= 400) { fail(`sales 建学生失败: ${JSON.stringify(stu.body)}`); await browser.close(); process.exit(1); }
  const stuId = stu.body.data.id;

  const order = await api(page, "/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId: stuId, campusId: yxc2.id,
      items: [{ skuId: pickedSku.id, quantity: 1, periods }],
      goodsItems: [],
      discountPolicyIds: [], discountPolicyAmounts: {},
      couponIds: [], depositIds: [], adjustPrice: 0,
    }),
  });
  if (order.status >= 400) { fail(`sales 建订单失败: ${JSON.stringify(order.body)}`); await browser.close(); process.exit(1); }
  const orderId = order.body.data.id;
  ok(`sales 建订单 ${order.body.data.no}`);

  // sales 提交 offline 凭证 → 推到 status=5
  const submitProof = await api(page, "/api/payments/offline", {
    method: "POST",
    body: JSON.stringify({
      orderId,
      subChannel: "emergency_qr",
      proofImages: ["https://example.com/test.jpg"],
      proofRemark: `${TAG} 自动化测试`,
    }),
  });
  if (submitProof.status >= 400) { fail(`sales 提交凭证失败: ${JSON.stringify(submitProof.body)}`); }
  else {
    const detail = await api(page, `/api/orders/${orderId}`);
    if (detail.body?.data?.status === 5) ok(`sales 订单已推到 status=5`);
    else fail(`sales 订单 status=${detail.body?.data?.status}（期望 5）`);
  }

  // 访问详情页 — 验证按钮不可见 + banner 简化文案
  await page.goto(`${BASE}/orders/${orderId}`);
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

  const salesBtn = await page.locator('button:has-text("前往财务对账")').first().isVisible({ timeout: 3000 }).catch(() => false);
  if (!salesBtn) ok("B: sales 视角 — 前往财务对账按钮不可见 ✓");
  else fail("B: sales 视角 — 前往财务对账按钮应隐藏但可见");

  await page.waitForTimeout(500);
  const salesBannerText = await page.locator('text=客户已完成支付').first().textContent({ timeout: 5000 }).catch(() => "");
  if (salesBannerText.includes("请联系校区管理员或财务")) {
    ok(`B: sales banner 简化文案 — ${salesBannerText.slice(0, 80)}...`);
  } else {
    fail(`B: sales banner 简化文案缺失: ${salesBannerText.slice(0, 200)}`);
  }
  if (!salesBannerText.includes("如需作废，请到财务页") && !salesBannerText.includes("如需退款，请待财务")) {
    ok("B: sales 不显示完整版 banner（含财务操作指引）");
  } else {
    fail("B: sales 看到了完整版 banner 文案（应该简化）");
  }

  const salesCancelBtn = page.locator('button:has-text("取消订单")').first();
  const cancelDisabled = await salesCancelBtn.isDisabled({ timeout: 3000 }).catch(() => false);
  if (cancelDisabled) ok("B: sales 取消按钮仍 disabled（守卫生效）");
  else fail("B: sales 取消按钮未 disable");

  await page.screenshot({ path: "/tmp/dev-phase3-sales-view.png", fullPage: true });
  console.log("  截图: /tmp/dev-phase3-sales-view.png");

  // ========== 阶段 3：清理（admin 拒绝凭证 → 回 status=0 → 取消 → 课时回收）==========
  await logout(page);
  await login(page, "admin", "abc123");
  const detailAfter = await api(page, `/api/orders/${orderId}`);
  const paymentId = detailAfter.body?.data?.payment?.id;
  if (paymentId) {
    const reject = await api(page, `/api/payments/${paymentId}/review`, {
      method: "POST",
      body: JSON.stringify({ reviewStatus: 3, reviewComment: `${TAG} 清理` }),
    });
    if (reject.status >= 400) console.warn(`清理-拒绝凭证失败: ${JSON.stringify(reject.body)}`);
    else ok("清理: admin 已拒绝凭证 → status 5→0");
  }
  const cancel = await api(page, `/api/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({
      _action: "cancel",
      reasonCode: "operational_void",
      reason: `${TAG} 自动化测试清理 - 仅做 UX 验证用途，无实际业务`,
      confirmText: "CANCEL",
    }),
  });
  if (cancel.status >= 400) console.warn(`清理-取消失败: ${JSON.stringify(cancel.body)}`);
  else ok("清理: 订单已取消（课时已回收）");

  await browser.close();

  console.log("\n========== UX 修复验证结果 ==========");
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
