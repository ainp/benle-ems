/**
 * Phase 1-6 端到端"用户旅程"全链路测试
 *
 * 覆盖：
 *  Phase 1+2  课程→SKU(4 期模板) 配置 (API)
 *  Phase 3    下订单 (按期 + 2:1 分摊 + 教材减免)
 *  Phase 4    考勤扣课时 → 教材首次确认；按期选班；按期退费；一期一合同
 *  Phase 5    审批列表/详情按期展示（API 字段齐全）
 *  Phase 6    转期：same / downgrade / upgrade（含补差订单激活）
 *
 * 跑法：
 *  - 默认走 baseURL（playwright.config.ts，本地 dev http://localhost:20300）
 *  - 跑生产：E2E_BASE_URL=https://ems.ben-le.cn E2E_PASS=abc123abc playwright test full-journey.spec.ts
 *  - 本测试自带登录，不依赖 storageState
 */
import { test, expect, type Page } from "@playwright/test";

const E2E_USER = process.env.E2E_USER ?? "admin";
const E2E_PASS = process.env.E2E_PASS ?? "abc123";

// 跳过 setup 依赖，每个 worker 独立登录
test.use({ storageState: { cookies: [], origins: [] } });

const TAG = `j_${Date.now().toString(36)}`;

interface ApiResp<T = unknown> { status: number; body: { success?: boolean; data?: T; error?: { message?: string } } | unknown }

async function api<T = unknown>(page: Page, path: string, init?: { method?: string; body?: string }): Promise<ApiResp<T>> {
  return page.evaluate(async ([p, i]) => {
    const r = await fetch(p, {
      ...(i ?? {}),
      headers: { "Content-Type": "application/json", ...((i?.headers) ?? {}) },
    });
    const t = await r.text();
    try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
  }, [path, init] as const) as Promise<ApiResp<T>>;
}

interface IdData { id: string }

interface Ctx {
  categoryId: string;
  campusId: string;
  studentId: string;
  textbookId: string;
  courseId: string;
  upgradeCourseId: string;
  skuId: string;
  upgradeSkuId: string;
  orderId?: string;
  upgradeOrderId?: string;
  classId?: string;
  policyId?: string;
}
const ctx: Ctx = {} as Ctx;

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(E2E_USER);
  await page.getByLabel("密码").fill(E2E_PASS);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(/\/$|dashboard|\/orders|\/students|\/marketing|\/finance|\/classes|\/settings|\/reports|\/class-hours|\/remedials/, { timeout: 15_000 });
}

test.describe.serial("Phase 1-6 全旅程", () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test("0. 准备：分类/校区/学生/教材/课程/SKU(4 期)/班级/优惠政策", async ({ page }) => {
    const cat = await api<{ id: string }[]>(page, "/api/categories");
    ctx.categoryId = (cat.body as { data: IdData[] }).data[0].id;
    const camp = await api<IdData[]>(page, "/api/campuses?simple=true");
    ctx.campusId = (camp.body as { data: IdData[] }).data[0].id;

    const stu = await api(page, "/api/students", {
      method: "POST",
      body: JSON.stringify({ name: `[${TAG}] 旅程生`, gender: 1, mobile: "13800" + String(Date.now()).slice(-6), campusId: ctx.campusId }),
    });
    ctx.studentId = (stu.body as { data: IdData }).data.id;

    const tb = await api(page, "/api/goods", {
      method: "POST",
      body: JSON.stringify({ name: `[${TAG}] 教材`, categoryType: "material", price: 10000, status: 1 }),
    });
    ctx.textbookId = (tb.body as { data: IdData }).data.id;

    const course = await api(page, "/api/courses", {
      method: "POST",
      body: JSON.stringify({ name: `[${TAG}] 课程`, categoryId: ctx.categoryId, status: 1 }),
    });
    ctx.courseId = (course.body as { data: IdData }).data.id;

    const sku = await api(page, `/api/courses/${ctx.courseId}/skus`, {
      method: "POST",
      body: JSON.stringify({
        name: `[${TAG}] 年报`, price: 120000,
        periodTemplates: [
          { seqNo: 1, allowedSeasons: ["spring"], periodHours: 30, tuition: 30000, textbookGoodsId: ctx.textbookId, textbookPrice: 10000 },
          { seqNo: 2, allowedSeasons: ["summer"], periodHours: 30, tuition: 30000, textbookGoodsId: ctx.textbookId, textbookPrice: 10000 },
          { seqNo: 3, allowedSeasons: ["autumn"], periodHours: 30, tuition: 30000, textbookGoodsId: ctx.textbookId, textbookPrice: 10000 },
          { seqNo: 4, allowedSeasons: ["winter"], periodHours: 30, tuition: 30000, textbookGoodsId: ctx.textbookId, textbookPrice: 10000 },
        ],
      }),
    });
    expect((sku.body as { success: boolean }).success).toBe(true);
    const skuData = (sku.body as { data: IdData & { period: number; kind: string } }).data;
    ctx.skuId = skuData.id;
    expect(skuData.period).toBe(120);
    expect(skuData.kind).toBe("normal");

    // 升档专用 SKU
    const upgradeCourse = await api(page, "/api/courses", {
      method: "POST",
      body: JSON.stringify({ name: `[${TAG}] 升档课`, categoryId: ctx.categoryId, status: 1 }),
    });
    ctx.upgradeCourseId = (upgradeCourse.body as { data: IdData }).data.id;
    const upSku = await api(page, `/api/courses/${ctx.upgradeCourseId}/skus`, {
      method: "POST",
      body: JSON.stringify({
        name: `[${TAG}] 寒暑转春秋`, price: 5000, kind: "transfer_upgrade",
        periodTemplates: [
          { seqNo: 1, allowedSeasons: ["spring"], periodHours: 1, tuition: 5000, textbookGoodsId: null, textbookPrice: 0 },
        ],
      }),
    });
    const upSkuData = (upSku.body as { data: IdData & { kind: string } }).data;
    ctx.upgradeSkuId = upSkuData.id;
    expect(upSkuData.kind).toBe("transfer_upgrade");

    // 班级（春/2026）
    const cls = await api(page, "/api/classes", {
      method: "POST",
      body: JSON.stringify({ name: `[${TAG}] 春班`, campusId: ctx.campusId, courseId: ctx.courseId, maxStudent: 10 }),
    });
    ctx.classId = (cls.body as { data: IdData }).data.id;
  });

  test("Phase 3: 下订单（4 期）+ 2:1 分摊验证", async ({ page }) => {
    await page.goto("/");

    // 创建一个 tuition 减免政策
    const policy = await api(page, "/api/discount-policies", {
      method: "POST",
      body: JSON.stringify({
        name: `[${TAG}] 学费减免600`,
        type: 1, value: 60000, scope: 0, applyTo: "tuition",
        needApproval: false, approverType: 1, status: 1, sort: 0,
      }),
    });
    ctx.policyId = (policy.body as { data: IdData }).data.id;

    // calc-price 预览
    const periods4 = [
      { seqNo: 1, season: "spring", seasonYear: 2026, classId: null },
      { seqNo: 2, season: "summer", seasonYear: 2026, classId: null },
      { seqNo: 3, season: "autumn", seasonYear: 2026, classId: null },
      { seqNo: 4, season: "winter", seasonYear: 2026, classId: null },
    ];
    const calc = await api(page, "/api/orders/calc-price", {
      method: "POST",
      body: JSON.stringify({
        studentId: ctx.studentId, campusId: ctx.campusId,
        items: [{ skuId: ctx.skuId, quantity: 1, periods: periods4 }],
        discountPolicyIds: [ctx.policyId],
      }),
    });
    const data = (calc.body as { data: { items: { periods: { season: string; tuitionDiscount: number }[] }[] } }).data;
    const bySeason: Record<string, number> = {};
    for (const p of data.items[0].periods) bySeason[p.season] = p.tuitionDiscount;
    expect(bySeason.spring).toBe(20000);
    expect(bySeason.autumn).toBe(20000);
    expect(bySeason.summer).toBe(10000);
    expect(bySeason.winter).toBe(10000);

    // 实际下单
    const order = await api(page, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        studentId: ctx.studentId, campusId: ctx.campusId,
        items: [{ skuId: ctx.skuId, quantity: 1, periods: periods4 }],
      }),
    });
    expect((order.body as { success: boolean }).success).toBe(true);
    ctx.orderId = (order.body as { data: IdData }).data.id;
  });

  test("Phase 4 + UI smoke: 订单详情页可见、按期渲染", async ({ page }) => {
    await page.goto(`/orders/${ctx.orderId}`);
    await expect(page.getByText("订单项目")).toBeVisible({ timeout: 10000 });
    // 至少有 4 个期序号 #1 #2 #3 #4
    for (const seq of ["#1", "#2", "#3", "#4"]) {
      await expect(page.getByText(seq, { exact: true }).first()).toBeVisible();
    }
  });

  test("Phase 4 批 2: 按期选班 API 校验", async ({ page }) => {
    await page.goto("/");
    const detail = await api(page, `/api/orders/${ctx.orderId}`);
    const period1Id = (detail.body as { data: { items: { periods: { id: string; seqNo: number }[] }[] } }).data.items[0].periods[0].id;

    const patch = await api(page, `/api/order-item-periods/${period1Id}`, {
      method: "PATCH",
      body: JSON.stringify({ classId: ctx.classId }),
    });
    expect((patch.body as { success: boolean }).success).toBe(true);
  });

  test("Phase 4 批 3: 按期退费整流程", async ({ page }) => {
    await page.goto("/");
    const detail = await api(page, `/api/orders/${ctx.orderId}`);
    const orderItemId = (detail.body as { data: { items: { id: string }[] } }).data.items[0].id;

    // 预览（第 4 期 winter）
    const preview = await api(page, `/api/refunds/by-period?orderItemId=${orderItemId}&seqNos=4`);
    expect((preview.body as { data: { totalAmount: number } }).data.totalAmount).toBe(40000);

    // 创建申请
    const created = await api(page, "/api/refunds/by-period", {
      method: "POST",
      body: JSON.stringify({ orderItemId, seqNos: [4] }),
    });
    const refundId = (created.body as { data: IdData }).data.id;

    // 审批
    const approved = await api(page, `/api/refunds/${refundId}/approve-period`, {
      method: "POST", body: JSON.stringify({}),
    });
    expect((approved.body as { data: { refundAmount: number } }).data.refundAmount).toBe(40000);

    // 重复退已退期 → 拒
    const dup = await api(page, "/api/refunds/by-period", {
      method: "POST",
      body: JSON.stringify({ orderItemId, seqNos: [4] }),
    });
    expect((dup.body as { success: boolean }).success).toBe(false);
  });

  test("Phase 4 批 4: 一期一合同（签署）", async ({ page }) => {
    await page.goto("/");
    const sign = await api(page, `/api/sign/order/${ctx.orderId}`, {
      method: "PUT",
      body: JSON.stringify({
        parentName: "测试家长", parentIdNo: "110101199001011234",
        parentMobile: "13800138000", parentRelation: "父亲",
        signatureData: "data:image/png;base64,iVBORw0KGgo=",
      }),
    });
    // 签署后第 4 期已退（Phase 4 批 3 测试退掉）；其他 3 期生成 3 份合同
    expect((sign.body as { data: { agreementCount: number } }).data.agreementCount).toBe(3);

    const detail = await api(page, `/api/orders/${ctx.orderId}`);
    const ags = (detail.body as { data: { agreements: { totalPeriod: number; totalAmount: number }[] } }).data.agreements;
    expect(ags.length).toBe(3);
    for (const ag of ags) {
      expect(ag.totalPeriod).toBe(30);
      expect(ag.totalAmount).toBe(40000);
    }
  });

  test("Phase 5: 审批列表 API 包含 items + periods 字段（小程序消费）", async ({ page }) => {
    await page.goto("/");
    // 用我们之前那个学费减免政策创建一个需要审批的订单
    const needApprovalPolicy = await api(page, "/api/discount-policies", {
      method: "POST",
      body: JSON.stringify({
        name: `[${TAG}] 待审`, type: 1, value: 30000, scope: 0, applyTo: "tuition",
        needApproval: true, approverType: 2, approverUserId: await getMyUserId(page),
        status: 1, sort: 0,
      }),
    });
    const policyId = (needApprovalPolicy.body as { data: IdData }).data.id;

    const stu2Order = await api(page, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        studentId: ctx.studentId, campusId: ctx.campusId,
        items: [{ skuId: ctx.skuId, quantity: 1, periods: [
          { seqNo: 1, season: "spring", seasonYear: 2027, classId: null },
          { seqNo: 2, season: "summer", seasonYear: 2027, classId: null },
          { seqNo: 3, season: "autumn", seasonYear: 2027, classId: null },
          { seqNo: 4, season: "winter", seasonYear: 2027, classId: null },
        ] }],
        discountPolicyIds: [policyId],
      }),
    });
    const orderId2 = (stu2Order.body as { data: IdData }).data.id;

    const list = await api(page, "/api/orders/pending-approvals");
    const target = (list.body as { data: { order: { id: string; items: { periods: unknown[] }[] } }[] }).data.find((a) => a.order.id === orderId2);
    expect(target).toBeDefined();
    expect(target?.order.items?.[0]?.periods?.length).toBe(4);

    // 清理
    await api(page, `/api/orders/${orderId2}`, { method: "DELETE" });
    await api(page, `/api/discount-policies/${policyId}`, { method: "DELETE" });
  });

  test("Phase 6: 学员转期 — same / downgrade / upgrade(补差激活)", async ({ page }) => {
    await page.goto("/");
    const detail = await api(page, `/api/orders/${ctx.orderId}`);
    const periods = (detail.body as { data: { items: { periods: { id: string; seqNo: number; season: string }[] }[] } }).data.items[0].periods;
    const pSpring = periods.find(p => p.season === "spring")!;
    const pSummer = periods.find(p => p.season === "summer")!;
    const pAutumn = periods.find(p => p.season === "autumn")!;

    // same: 春→秋
    const tSame = await api(page, `/api/order-item-periods/${pSpring.id}/transfer`, {
      method: "POST",
      body: JSON.stringify({ toSeason: "autumn", toSeasonYear: 2026 }),
    });
    expect((tSame.body as { data: { kind: string; status: string } }).data.kind).toBe("same");
    expect((tSame.body as { data: { kind: string; status: string } }).data.status).toBe("active");

    // downgrade: 秋→暑（autumn→summer = standard→intensive = downgrade）
    const tDown = await api(page, `/api/order-item-periods/${pAutumn.id}/transfer`, {
      method: "POST",
      body: JSON.stringify({ toSeason: "summer", toSeasonYear: 2026 }),
    });
    expect((tDown.body as { data: { kind: string } }).data.kind).toBe("downgrade");

    // upgrade: 暑→春（pending）
    const tUp = await api(page, `/api/order-item-periods/${pSummer.id}/transfer`, {
      method: "POST",
      body: JSON.stringify({ toSeason: "spring", toSeasonYear: 2027 }),
    });
    expect((tUp.body as { data: { kind: string; status: string } }).data.kind).toBe("upgrade");
    expect((tUp.body as { data: { kind: string; status: string } }).data.status).toBe("pending");
    const transferId = (tUp.body as { data: { transfer: IdData } }).data.transfer.id;

    // 补差订单 + 激活
    const upgradeOrder = await api(page, "/api/orders", {
      method: "POST",
      body: JSON.stringify({
        studentId: ctx.studentId, campusId: ctx.campusId,
        items: [{ skuId: ctx.upgradeSkuId, quantity: 1, periods: [
          { seqNo: 1, season: "spring", seasonYear: 2027, classId: null },
        ] }],
        transferIds: [transferId],
      }),
    });
    expect((upgradeOrder.body as { success: boolean }).success).toBe(true);
    ctx.upgradeOrderId = (upgradeOrder.body as { data: IdData }).data.id;

    // 校验 pSummer 已变为 spring/2027
    const after = await api(page, `/api/orders/${ctx.orderId}`);
    const pAfter = (after.body as { data: { items: { periods: { id: string; season: string; seasonYear: number }[] }[] } }).data.items[0].periods.find(p => p.id === pSummer.id);
    expect(pAfter?.season).toBe("spring");
    expect(pAfter?.seasonYear).toBe(2027);
  });

  test("99. 清理（reverse 顺序）", async ({ page }) => {
    await page.goto("/");
    if (ctx.upgradeOrderId) await api(page, `/api/orders/${ctx.upgradeOrderId}`, { method: "DELETE" });
    if (ctx.orderId) await api(page, `/api/orders/${ctx.orderId}`, { method: "DELETE" });
    if (ctx.classId) await api(page, `/api/classes/${ctx.classId}`, { method: "DELETE" });
    if (ctx.skuId) await api(page, `/api/skus/${ctx.skuId}`, { method: "DELETE" });
    if (ctx.upgradeSkuId) await api(page, `/api/skus/${ctx.upgradeSkuId}`, { method: "DELETE" });
    if (ctx.courseId) await api(page, `/api/courses/${ctx.courseId}`, { method: "DELETE" });
    if (ctx.upgradeCourseId) await api(page, `/api/courses/${ctx.upgradeCourseId}`, { method: "DELETE" });
    if (ctx.policyId) await api(page, `/api/discount-policies/${ctx.policyId}`, { method: "DELETE" });
    if (ctx.textbookId) await api(page, `/api/goods?id=${ctx.textbookId}`, { method: "DELETE" });
    if (ctx.studentId) await api(page, `/api/students/${ctx.studentId}`, { method: "DELETE" });
  });
});

async function getMyUserId(page: Page): Promise<string> {
  const me = await api<{ user: { id: string } }>(page, "/api/auth/session");
  return (me.body as { user: { id: string } }).user.id;
}
