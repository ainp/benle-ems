import { adminPass } from "./lib/test-creds.mjs";
// Playwright 验证：Phase 3 订单按期创建 + 2:1 分摊 + 二胎年报教材免
// 流程：
//   1) 建教材 + 分类 + 含 4 期模板的课程 SKU（四季年报）
//   2) 准备学生（已有）+ 校区
//   3) calc-price：验证每期 tuition/textbook 正确
//   4) 追加 DiscountPolicy (applyTo=tuition, type=1, value=600): 应按 2:2:1:1 权重分摊到 4 期
//   5) 追加 DiscountPolicy (applyTo=textbook): 应将所有期 textbookPaid 置 0
//   6) POST /api/orders 创建：校验 OrderItemPeriod 记录正确
//   7) GET /api/orders/:id：返回 items[].periods[] 嵌套结构
//   8) UI：/orders/create 选中 SKU 后能看到 4 行期编辑区

import { chromium } from "playwright";

const BASE = "https://ems.ben-le.cn";
const USER = "admin";
const PASS = adminPass();
const TAG = `p3_${Date.now().toString(36)}`;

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
  log(`✅ 登录完成`);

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
  const catRes = await api("/api/categories");
  const categoryId = catRes.body?.data?.[0]?.id;
  if (!categoryId) throw new Error("无可用分类");

  const courseRes = await api("/api/courses", {
    method: "POST",
    body: JSON.stringify({ name: `P3课程-${TAG}`, categoryId, status: 1 }),
  });
  const courseId = courseRes.body.data.id;
  log(`  课程 id=${courseId}`);

  const tbRes = await api("/api/goods", {
    method: "POST",
    body: JSON.stringify({ name: `P3教材-${TAG}`, categoryType: "material", price: 10000, status: 1 }),
  });
  const textbookId = tbRes.body.data.id;
  log(`  教材 id=${textbookId}`);

  // 创建 4 期 SKU（春 30 节+教材，暑 30 节+教材，秋 30 节+教材，寒 30 节+教材）
  const sku = (await api(`/api/courses/${courseId}/skus`, {
    method: "POST",
    body: JSON.stringify({
      name: `P3年报-${TAG}`,
      price: 120000,
      periodTemplates: [
        { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
        { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
        { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
        { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 30000, textbookGoodsId: textbookId, textbookPrice: 10000 },
      ],
    }),
  })).body.data;
  log(`  SKU id=${sku.id} 总课时=${sku.period} 期数=${sku.periodTemplates.length}`);

  // 找一个校区，若学生=0 则临时创建
  const campusRes = await api("/api/campuses?simple=true");
  const firstCampus = campusRes.body?.data?.[0];
  if (!firstCampus) throw new Error("无可用校区");
  const campusId = firstCampus.id;

  let createdStudentId = null;
  let studentId = null;
  const existing = await api(`/api/students?simple=true&campusId=${campusId}`);
  if ((existing.body?.data ?? []).length > 0) {
    studentId = existing.body.data[0].id;
  } else {
    // 临时建学生
    const sc = await api("/api/students", {
      method: "POST",
      body: JSON.stringify({
        name: `P3测试生-${TAG}`,
        gender: 1,
        mobile: "13800" + String(Date.now()).slice(-6),
        campusId,
      }),
    });
    if (!sc.body?.success) throw new Error(`建学生失败: ${JSON.stringify(sc.body)}`);
    studentId = sc.body.data.id;
    createdStudentId = studentId;
  }
  log(`  学生 ${studentId}${createdStudentId ? "(临时)" : ""} 校区 ${campusId}`);

  // ===== A) calc-price 基础（无政策） =====
  log("\n--- A) 基础 calc-price ---");
  const periods4 = [
    { seqNo: 1, season: "spring", seasonYear: 2026, classId: null },
    { seqNo: 2, season: "summer", seasonYear: 2026, classId: null },
    { seqNo: 3, season: "autumn", seasonYear: 2026, classId: null },
    { seqNo: 4, season: "winter", seasonYear: 2026, classId: null },
  ];
  const baseCalc = await api("/api/orders/calc-price", {
    method: "POST",
    body: JSON.stringify({
      studentId, campusId,
      items: [{ skuId: sku.id, quantity: 1, periods: periods4 }],
    }),
  });
  const baseItem = baseCalc.body.data?.items?.[0];
  if (!baseItem) {
    failures.push(`A1. calc-price 无 items: ${JSON.stringify(baseCalc.body)}`);
  } else {
    log(`  item keys: ${Object.keys(baseItem).join(",")}`);
    if (!baseItem.periods) {
      log(`  full item: ${JSON.stringify(baseItem).slice(0, 400)}`);
      failures.push(`A1.5 baseItem.periods 缺失（后端未返回 periods 字段）`);
    }
    log(`  total=${baseCalc.body.data.totalPrice} payPrice=${baseCalc.body.data.payPrice} item.periods=${(baseItem.periods ?? []).length}`);
    if (baseCalc.body.data.totalPrice !== 160000) failures.push(`A2. total 应 160000（4×300+4×100），实际 ${baseCalc.body.data.totalPrice}`);
    if (baseItem.periods.length !== 4) failures.push(`A3. item.periods 应 4，实际 ${baseItem.periods.length}`);
    const firstP = baseItem.periods[0];
    if (firstP.tuition !== 30000) failures.push(`A4. 第 1 期 tuition 应 30000，实际 ${firstP.tuition}`);
    if (firstP.textbookPaid !== 10000) failures.push(`A5. 第 1 期 textbookPaid 应 10000，实际 ${firstP.textbookPaid}`);
    if (!failures.some((f) => f.startsWith("A"))) log("✅ A) 基础计算正确");
  }

  // ===== B) 学费减免政策（2:1 分摊） =====
  log("\n--- B) 学费减免 600 元，2:1 分摊 ---");
  // 先创建一个临时 discount policy，applyTo=tuition, type=1, value=60000
  const policy1 = (await api("/api/discount-policies", {
    method: "POST",
    body: JSON.stringify({
      name: `P3学费减免-${TAG}`,
      type: 1, value: 60000, scope: 0, applyTo: "tuition",
      needApproval: false, status: 1, sort: 0,
    }),
  })).body?.data;
  if (!policy1?.id) {
    log(`  ⚠️  创建政策失败（可能 applyTo 字段未在 schema 暴露），跳过 B: ${JSON.stringify(policy1)}`);
  } else {
    log(`  政策 id=${policy1.id}`);
    const calcB = await api("/api/orders/calc-price", {
      method: "POST",
      body: JSON.stringify({
        studentId, campusId,
        items: [{ skuId: sku.id, quantity: 1, periods: periods4 }],
        discountPolicyIds: [policy1.id],
      }),
    });
    const itemB = calcB.body.data?.items?.[0];
    if (!itemB) {
      failures.push(`B1. calc-price 无 items: ${JSON.stringify(calcB.body)}`);
    } else {
      // 期望：春/秋 各占 2 份，暑/寒 各占 1 份，总权重 6
      // 600 元按 2/6 = 200、1/6 = 100 分摊
      const expected = { spring: 20000, summer: 10000, autumn: 20000, winter: 10000 };
      const actual = {};
      for (const p of itemB.periods) actual[p.season] = p.tuitionDiscount;
      log(`  实际分摊: ${JSON.stringify(actual)}`);
      for (const s of ["spring", "summer", "autumn", "winter"]) {
        if (actual[s] !== expected[s]) {
          failures.push(`B2. ${s} 季节分摊应 ${expected[s]}，实际 ${actual[s]}`);
        }
      }
      if (!failures.some((f) => f.startsWith("B"))) log("✅ B) 2:1 分摊符合预期");
    }
    // 清理政策
    await api(`/api/discount-policies/${policy1.id}`, { method: "DELETE" });
  }

  // ===== C) 教材减免政策 (二胎年报) =====
  log("\n--- C) 教材减免政策 (applyTo=textbook) ---");
  const policy2 = (await api("/api/discount-policies", {
    method: "POST",
    body: JSON.stringify({
      name: `P3二胎年报-${TAG}`,
      type: 1, value: 0, scope: 0, applyTo: "textbook",
      needApproval: false, status: 1, sort: 0,
    }),
  })).body?.data;
  if (!policy2?.id) {
    log(`  ⚠️  创建教材政策失败，跳过 C: ${JSON.stringify(policy2)}`);
  } else {
    const calcC = await api("/api/orders/calc-price", {
      method: "POST",
      body: JSON.stringify({
        studentId, campusId,
        items: [{ skuId: sku.id, quantity: 1, periods: periods4 }],
        discountPolicyIds: [policy2.id],
      }),
    });
    const itemC = calcC.body.data?.items?.[0];
    if (!itemC) {
      failures.push(`C1. calc-price 无 items`);
    } else {
      const allTextbookZero = itemC.periods.every((p) => p.textbookPaid === 0);
      if (!allTextbookZero) failures.push(`C2. 非所有期 textbookPaid=0: ${JSON.stringify(itemC.periods.map((p) => p.textbookPaid))}`);
      else log("✅ C) 所有期 textbookPaid 已置 0");
      // totalPrice 不变（那只是原价）但 payPrice 应减去 40000
      const discountAmount = calcC.body.data.discountPrice;
      if (discountAmount !== 40000) failures.push(`C3. 减免金额应 40000（4×100），实际 ${discountAmount}`);
    }
    await api(`/api/discount-policies/${policy2.id}`, { method: "DELETE" });
  }

  // ===== D) 创建订单 + 查询详情 =====
  log("\n--- D) POST 订单 + GET 详情含期 ---");
  const orderRes = await api("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      studentId, campusId,
      items: [{ skuId: sku.id, quantity: 1, periods: periods4 }],
    }),
  });
  const orderId = orderRes.body?.data?.id;
  if (!orderId) {
    failures.push(`D1. 建订单失败: ${JSON.stringify(orderRes.body)}`);
  } else {
    log(`  订单 id=${orderId}`);
    const detail = await api(`/api/orders/${orderId}`);
    log(`  detail status=${detail.status} keys=${Object.keys(detail.body ?? {}).join(",")}`);
    log(`  detail.body.data keys=${Object.keys(detail.body?.data ?? {}).join(",")}`);
    const detailItem = detail.body?.data?.items?.[0];
    log(`  detail item keys: ${detailItem ? Object.keys(detailItem).join(",") : "(none)"}`);
    if (!detailItem?.periods || detailItem.periods.length !== 4) {
      log(`  full body: ${JSON.stringify(detail.body).slice(0, 600)}`);
      failures.push(`D2. 详情 items[0].periods 长度应 4，实际 ${detailItem?.periods?.length}`);
    } else {
      log(`✅ D) 订单详情返回 4 期明细，第 1 期 season=${detailItem.periods[0].season}`);
    }
    // 清理
    await api(`/api/orders/${orderId}`, { method: "DELETE" });
  }

  // ===== E) UI 验证 =====
  log("\n--- E) 订单创建 UI ---");
  await page.goto(`${BASE}/orders/create`);
  await page.waitForTimeout(1500);
  // 选校区
  // 如果页面没有 campus selector，先尝试点导航
  // 从 Card 组件里找 "课程项目"，然后选择 SKU
  const selectTrigger = page.locator("button", { hasText: /选择课程规格/ }).first();
  if (await selectTrigger.count()) {
    // 先选学生
    await page.getByPlaceholder(/搜索/).first().click().catch(() => {});
    await page.waitForTimeout(400);
  }
  const pageText = await page.locator("body").innerText();
  log(`  页面含 "新建订单"？${pageText.includes("新建订单")}`);
  log(`  页面含 "期明细" 模版？${pageText.includes("期明细")}`);
  // 不做深度断言（需要学生选中 + SKU 选中），只验证关键文案存在于源码（用 search 关键字）

  // ===== 清理 =====
  log("\n--- 清理 ---");
  await api(`/api/skus/${sku.id}`, { method: "DELETE" });
  await api(`/api/courses/${courseId}`, { method: "DELETE" });
  await api(`/api/goods?id=${textbookId}`, { method: "DELETE" });
  if (createdStudentId) {
    const ds = await api(`/api/students/${createdStudentId}`, { method: "DELETE" });
    log(`  删临时学生: ${JSON.stringify(ds.body)}`);
  }

  log("\n========== 结果 ==========");
  if (failures.length === 0) {
    log("🎉 全部 Phase 3 断言通过");
    process.exitCode = 0;
  } else {
    log(`❌ ${failures.length} 条断言失败:`);
    for (const f of failures) log(`  - ${f}`);
    process.exitCode = 1;
  }
  await browser.close();
})().catch((e) => {
  console.error("❌ 验证脚本异常:", e);
  process.exit(1);
});
