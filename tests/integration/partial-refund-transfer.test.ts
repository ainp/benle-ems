/**
 * Phase 7 partial 退费 + partial 转期集成测试
 *
 * 与 period-refund.error.test.ts 不同：本测试用 status=10 + Payment + ClassHour 完整 prep，
 * 跑完整 service 事务，验证 DB 副作用（refundedAt + periodHours 缩水 + ClassStudent 退班 + Refund.plan V2）。
 *
 * 测试用例：
 *  T1. partial 退费 preview 返回 V2 mode=partial + perPeriod.needsSplit=true
 *  T2. partial 退费 create with actualAmount=theoretical → Refund 落库 plan.mode=partial
 *  T3. partial 退费 create with actual<theoretical → 强制 differenceReason ≥10 字
 *  T4. partial 退费 create with sales 角色 actual>theoretical → 拒绝（403 语义）
 *  T5. partial 退费 approve → periodHours 缩水 + classId 置 null + ClassStudent.status 1→2 + ClassHour 减
 *  T6. partial 转期 preview 返回 splitMode=partial + partial.consumedHours/keptTuition/newPeriodTuition 字段
 *  T7. partial 转期 execute upgrade → PeriodTransfer.splitMode=partial + consumedHoursAtSplit + upgradeOrderId
 *  T8. 退费/转期幂等：同期再次发起被拒
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  previewPeriodRefund,
  createPeriodRefundRequest,
  approvePeriodRefund,
} from "@/services/finance-refund.service";
import {
  previewTransfer,
  transferPeriod,
} from "@/services/period-transfer.service";

const TAG = `pte_${Date.now().toString(36)}`;

let campusId: string;
let categoryId: string;
let courseId: string;
let textbookId: string;
let skuId: string;
let studentId: string;
let orderId: string;
let orderItemId: string;
let paymentId: string;
let classHourId: string;
// 4 季完整 periods
let p1Id: string; // spring 30节 ¥300 — partial 退费目标（consumed=4）
let p2Id: string; // summer 30节 ¥160 — partial 转期目标（consumed=2）
let p3Id: string; // autumn 30节 ¥300 — ref 期（spring 转走时作 ref）
let p4Id: string; // winter 30节 ¥160 — ref 期
let classP1Id: string; // p1 关联班级
let testUserId: string; // 真实 admin user id（避免 FK 错误）

beforeAll(async () => {
  const cat = await prisma.courseCategory.findFirst({ where: { deletedAt: null } });
  const camp = await prisma.campus.findFirst();
  const adminUser = await prisma.user.findFirst({ where: { username: "admin" } });
  if (!cat || !camp || !adminUser) throw new Error("缺 cat/campus/admin user");
  categoryId = cat.id; campusId = camp.id;
  testUserId = adminUser.id;

  const stu = await prisma.student.create({
    data: { name: `[${TAG}] s`, gender: 1, mobile: `139${Date.now().toString().slice(-8)}`, campusId },
  });
  studentId = stu.id;

  const tb = await prisma.goods.create({ data: { name: `[${TAG}] tb`, categoryType: "material", price: 1000, status: 1 } });
  textbookId = tb.id;

  const course = await prisma.course.create({ data: { name: `[${TAG}] c`, categoryId, status: 1 } });
  courseId = course.id;

  const sku = await prisma.courseSku.create({
    data: {
      courseId, name: `[${TAG}] sku`, price: 92000, period: 120, kind: "normal", seasonality: "seasonal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 0 },
          { seqNo: 2, allowedSeasons: "summer", periodHours: 30, tuition: 16000, textbookGoodsId: tb.id, textbookPrice: 0 },
          { seqNo: 3, allowedSeasons: "autumn", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 0 },
          { seqNo: 4, allowedSeasons: "winter", periodHours: 30, tuition: 16000, textbookGoodsId: tb.id, textbookPrice: 0 },
        ],
      },
    },
  });
  skuId = sku.id;

  // 订单 status=10 已对账
  const order = await prisma.order.create({
    data: {
      no: `O${TAG}`,
      studentId, campusId,
      totalPrice: 92000, payPrice: 92000,
      status: 10, approvalStatus: 1,
      remark: `__E2E_PHASE7_INT ${TAG}`,
    },
  });
  orderId = order.id;

  const oi = await prisma.orderItem.create({
    data: { orderId, skuId, courseId, courseName: `[${TAG}] c`, period: 120, quantity: 1, originalPrice: 92000, payPrice: 92000 },
  });
  orderItemId = oi.id;

  // Payment status=10
  const pay = await prisma.payment.create({
    data: { no: `P${TAG}`, orderId, payMethod: "offline", subChannel: "pos", price: 92000, status: 10, reviewStatus: 2 },
  });
  paymentId = pay.id;

  // ClassHour
  const ch = await prisma.classHour.create({
    data: {
      studentId, courseId, campusId,
      orderItemId, orderId,
      period: 120, periodRemains: 114, // 模拟 p1 消耗 4 + p2 消耗 2 = 6
      tuition: 92000, tuitionRemains: 92000 - Math.floor(30000 * 4 / 30) - Math.floor(16000 * 2 / 30),
      unitPrice: 92000 / 120,
    },
  });
  classHourId = ch.id;

  // p1 (spring) consumed=4 + 教材已确认
  const p1 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 1, season: "spring", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000,
      textbookGoodsId: textbookId, textbookOriginalPrice: 0, textbookPaid: 0,
      consumedHours: 4, textbookRevenueRecognized: true, textbookRecognizedAt: new Date(),
    },
  });
  p1Id = p1.id;

  // p1 关联班级 + ClassStudent
  const cls = await prisma.class.create({
    data: {
      no: `cls_${TAG}_p1`, name: `[${TAG}] spring`,
      courseId, season: "spring", seasonYear: 2026,
      campusId, deduct: 1, maxStudent: 10,
      startTime: new Date(), endTime: new Date(Date.now() + 90 * 24 * 3600 * 1000),
    },
  });
  classP1Id = cls.id;
  await prisma.orderItemPeriod.update({ where: { id: p1.id }, data: { classId: cls.id } });
  await prisma.classStudent.create({ data: { classId: cls.id, studentId, status: 1 } });

  // p2 (summer) consumed=2
  const p2 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 2, season: "summer", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 16000, tuition: 16000,
      textbookGoodsId: textbookId, textbookOriginalPrice: 0, textbookPaid: 0,
      consumedHours: 2, textbookRevenueRecognized: true, textbookRecognizedAt: new Date(),
    },
  });
  p2Id = p2.id;

  // p3 (autumn) ref 期
  const p3 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 3, season: "autumn", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000,
      textbookGoodsId: textbookId, textbookOriginalPrice: 0, textbookPaid: 0,
    },
  });
  p3Id = p3.id;

  // p4 (winter) ref 期
  const p4 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 4, season: "winter", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 16000, tuition: 16000,
      textbookGoodsId: textbookId, textbookOriginalPrice: 0, textbookPaid: 0,
    },
  });
  p4Id = p4.id;
});

afterAll(async () => {
  // 清理顺序：先删依赖（Refund/PeriodTransfer/ClassStudent）再删主表
  await prisma.refund.deleteMany({ where: { studentId } });
  await prisma.periodTransfer.deleteMany({ where: { fromPeriodId: { in: [p1Id, p2Id, p3Id, p4Id] } } });
  // 删该 student 下所有非主订单（含 transfer 创建的补差订单 OT*，remark 不含 TAG 所以按 student 过滤）
  const allOrdersOfStu = await prisma.order.findMany({ where: { studentId }, select: { id: true } });
  for (const o of allOrdersOfStu) {
    if (o.id === orderId) continue;
    await prisma.orderItem.deleteMany({ where: { orderId: o.id } });
    await prisma.order.deleteMany({ where: { id: o.id } });
  }
  await prisma.classHourLedger.deleteMany({ where: { classHourId } });
  await prisma.classHour.deleteMany({ where: { id: classHourId } });
  await prisma.classStudent.deleteMany({ where: { classId: classP1Id } });
  await prisma.agreement.deleteMany({ where: { orderId } });
  await prisma.orderItemPeriod.deleteMany({ where: { orderItemId } });
  await prisma.orderItem.deleteMany({ where: { id: orderItemId } });
  await prisma.payment.deleteMany({ where: { id: paymentId } });
  await prisma.order.deleteMany({ where: { id: orderId } });
  await prisma.class.deleteMany({ where: { id: classP1Id } });
  await prisma.courseSku.deleteMany({ where: { id: skuId } });
  await prisma.course.deleteMany({ where: { id: courseId } });
  await prisma.goods.deleteMany({ where: { id: textbookId } });
  await prisma.student.deleteMany({ where: { id: studentId } });
  await prisma.$disconnect();
});

// ============ T1-T2: partial 退费 preview + create ============
describe("Phase 7 partial 退费", () => {
  it("T1. preview 返回 V2 mode=partial + needsSplit=true", async () => {
    const r = await previewPeriodRefund({ orderItemId, seqNos: [1] });
    expect(r.mode).toBe("partial");
    expect(r.perPeriod).toHaveLength(1);
    const per = r.perPeriod[0];
    expect(per.needsSplit).toBe(true);
    expect(per.consumedHours).toBe(4);
    expect(per.remainsHours).toBe(26);
    expect(per.theoreticalTuition).toBe(Math.floor(30000 * 26 / 30)); // 26000
    expect(per.theoreticalTextbook).toBe(0); // 教材已确认
    expect(r.theoreticalTotal).toBe(26000);
    expect(r.totalRemainsHours).toBe(26);
  });

  it("T2. create with actualAmount=theoretical → Refund 落库 plan.mode=partial", async () => {
    const refund = await createPeriodRefundRequest(
      { orderItemId, seqNos: [1], actualAmount: 26000, comment: `${TAG} T2` },
      { userId: testUserId, isSuperAdmin: true, roles: ["super_admin"] },
    );
    expect(refund.refundType).toBe(2);
    expect(refund.refundPrice).toBe(26000);
    const plan = refund.plan as unknown as { mode: string; perPeriod: Array<{ needsSplit: boolean }>; actualTotal: number; theoreticalTotal: number };
    expect(plan.mode).toBe("partial");
    expect(plan.actualTotal).toBe(26000);
    expect(plan.theoreticalTotal).toBe(26000);
    expect(plan.perPeriod[0].needsSplit).toBe(true);
    // 清理（同一期同时只允许 1 个 pending）
    await prisma.refund.delete({ where: { id: refund.id } });
  });

  it("T3. create with actual<theoretical 但无 differenceReason → 抛错", async () => {
    await expect(
      createPeriodRefundRequest(
        { orderItemId, seqNos: [1], actualAmount: 20000 },
        { userId: testUserId, isSuperAdmin: true, roles: ["super_admin"] },
      ),
    ).rejects.toThrow(/差额说明/);
  });

  it("T3b. create with actual<theoretical + reason ≥10字 → 落库", async () => {
    const refund = await createPeriodRefundRequest(
      { orderItemId, seqNos: [1], actualAmount: 20000, differenceReason: "客户同意承担违约金 ¥60" },
      { userId: testUserId, isSuperAdmin: true, roles: ["super_admin"] },
    );
    expect(refund.refundPrice).toBe(20000);
    const plan = refund.plan as unknown as { difference: number; differenceReason: string };
    expect(plan.difference).toBe(20000 - 26000);
    expect(plan.differenceReason).toContain("承担违约金");
    await prisma.refund.delete({ where: { id: refund.id } });
  });

  it("T4. sales 角色 actual>theoretical → 拒绝", async () => {
    await expect(
      createPeriodRefundRequest(
        { orderItemId, seqNos: [1], actualAmount: 30000, differenceReason: "测试超额退款不应该被销售提交" },
        { userId: testUserId, isSuperAdmin: false, roles: ["sales"] },
      ),
    ).rejects.toThrow(/仅超管.*校区管理员/);
  });

  it("T4b. super_admin actual>theoretical + OVER + reason → 落库", async () => {
    const refund = await createPeriodRefundRequest(
      {
        orderItemId, seqNos: [1], actualAmount: 30000,
        differenceReason: "客户投诉补偿额外退 ¥40，已领导批准",
        confirmText: "OVER",
      },
      { userId: testUserId, isSuperAdmin: true, roles: ["super_admin"] },
    );
    expect(refund.refundPrice).toBe(30000);
    const plan = refund.plan as unknown as { difference: number };
    expect(plan.difference).toBe(30000 - 26000);
    await prisma.refund.delete({ where: { id: refund.id } });
  });

  it("T5. approve partial → periodHours 缩水 + classId 置 null + ClassStudent 退班 + ClassHour 减", async () => {
    // 用 actual=theoretical 创建一个 refund 走审批
    const refund = await createPeriodRefundRequest(
      { orderItemId, seqNos: [1], actualAmount: 26000, comment: `${TAG} T5` },
      { userId: testUserId, isSuperAdmin: true, roles: ["super_admin"] },
    );

    // 审批前 snapshot
    const beforeCh = await prisma.classHour.findUnique({ where: { id: classHourId } });
    const beforeCs = await prisma.classStudent.findUnique({
      where: { classId_studentId: { classId: classP1Id, studentId } },
    });
    expect(beforeCs?.status).toBe(1);

    await approvePeriodRefund(refund.id, testUserId, `${TAG} approved`);

    // 审批后验证
    const p1After = await prisma.orderItemPeriod.findUnique({ where: { id: p1Id } });
    expect(p1After?.periodHours).toBe(4); // 30 → 4 缩水
    expect(p1After?.originPeriodHours).toBe(30); // 审计字段
    expect(p1After?.tuition).toBe(Math.floor(30000 * 4 / 30)); // 4000（已消耗对应）
    expect(p1After?.classId).toBeNull(); // 置 null
    expect(p1After?.refundedAt).not.toBeNull();
    expect(p1After?.refundAmount).toBe(26000);
    expect(p1After?.splitFromTransferAt).not.toBeNull();

    const csAfter = await prisma.classStudent.findUnique({
      where: { classId_studentId: { classId: classP1Id, studentId } },
    });
    expect(csAfter?.status).toBe(2); // 1→2 退班

    const chAfter = await prisma.classHour.findUnique({ where: { id: classHourId } });
    expect(chAfter?.period).toBe((beforeCh?.period ?? 0) - 26); // 净减 remains=26
    expect(chAfter?.periodRemains).toBe((beforeCh?.periodRemains ?? 0) - 26);

    // Ledger 写入
    const ledgers = await prisma.classHourLedger.findMany({ where: { classHourId, sourceType: "refund" } });
    expect(ledgers.length).toBeGreaterThan(0);
    expect(ledgers[0].description).toContain("拆期");
  });
});

// ============ T6-T7: partial 转期 ============
describe("Phase 7 partial 转期", () => {
  it("T6. preview partial 转期 summer→spring 因为 p1 已退（splitFromTransferAt 设了）守卫触发", async () => {
    // p1 已被 T5 退过 + 缩水，作 ref 不可用 — 测试 ref 守卫触发
    await expect(
      previewTransfer({ fromPeriodId: p2Id, toSeason: "spring", toSeasonYear: 2026 }),
    ).rejects.toThrow(/完整未动/);
  });

  it("T6b. preview partial 转期 summer→autumn → splitMode=partial + 字段齐全", async () => {
    const r = await previewTransfer({ fromPeriodId: p2Id, toSeason: "autumn", toSeasonYear: 2026 });
    expect(r.splitMode).toBe("partial");
    expect(r.partial).not.toBeNull();
    expect(r.partial?.consumedHours).toBe(2);
    expect(r.partial?.remainsHours).toBe(28);
    expect(r.partial?.keptTuition).toBe(Math.floor(16000 * 2 / 30)); // 1066
    expect(r.partial?.transferredTuition).toBe(16000 - 1066); // 14934
    expect(r.partial?.newPeriodTuition).toBe(30000); // autumn 满期
    // delta = 30000 - 14934 = 15066 > 0 → upgrade
    expect(r.partial?.settlementKind).toBe("upgrade");
    expect(r.priceDeltaCents).toBe(15066);
    expect(r.needsUpgradeOrder).toBe(true);
  });

  it("T7. execute partial 转期 upgrade → PeriodTransfer + upgradeOrder 都创建", async () => {
    const result = await transferPeriod({
      fromPeriodId: p2Id, toSeason: "autumn", toSeasonYear: 2026,
      note: `${TAG} T7 partial upgrade`,
      operatorId: testUserId,
    });
    expect(result.splitMode).toBe("partial");
    expect(result.status).toBe("pending");
    expect(result.kind).toBe("upgrade"); // archetype kind summer→autumn
    expect("upgradeOrder" in result && result.upgradeOrder).toBeTruthy();
    expect(result.priceDeltaCents).toBe(15066);

    // DB 校验：PeriodTransfer.splitMode=partial + consumedHoursAtSplit=2
    const transfer = await prisma.periodTransfer.findFirst({
      where: { fromPeriodId: p2Id, status: "pending" },
    });
    expect(transfer?.splitMode).toBe("partial");
    expect(transfer?.consumedHoursAtSplit).toBe(2);
    expect(transfer?.upgradeOrderId).toBeTruthy();
    expect(transfer?.priceDeltaCents).toBe(15066);
    // 未激活前 newPeriodId 为 null
    expect(transfer?.newPeriodId).toBeNull();

    // 未激活前 p2 不变
    const p2 = await prisma.orderItemPeriod.findUnique({ where: { id: p2Id } });
    expect(p2?.periodHours).toBe(30);
    expect(p2?.consumedHours).toBe(2);

    // 补差订单 status=0 待支付
    const upgradeOrder = await prisma.order.findUnique({ where: { id: transfer!.upgradeOrderId! } });
    expect(upgradeOrder?.status).toBe(0);
    expect(upgradeOrder?.payPrice).toBe(15066);
  });
});

// ============ T8: 幂等 ============
describe("Phase 7 幂等性", () => {
  it("T8. 同期已有 pending refund 再次发起 → 拒绝", async () => {
    // p4 (winter) prep consumedHours=1 + 不重复
    await prisma.orderItemPeriod.update({ where: { id: p4Id }, data: { consumedHours: 1 } });
    const r1 = await createPeriodRefundRequest(
      { orderItemId, seqNos: [4], actualAmount: Math.floor(16000 * 29 / 30) },
      { userId: testUserId, isSuperAdmin: true, roles: ["super_admin"] },
    );
    expect(r1.refundType).toBe(2);

    await expect(
      createPeriodRefundRequest(
        { orderItemId, seqNos: [4], actualAmount: Math.floor(16000 * 29 / 30) },
        { userId: testUserId, isSuperAdmin: true, roles: ["super_admin"] },
      ),
    ).rejects.toThrow(/已有待审批/);

    // 清理
    await prisma.refund.delete({ where: { id: r1.id } });
    await prisma.orderItemPeriod.update({ where: { id: p4Id }, data: { consumedHours: 0 } });
  });
});
