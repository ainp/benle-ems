/**
 * 按期退费错误路径覆盖（previewPeriodRefund / createPeriodRefundRequest / approvePeriodRefund）
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  previewPeriodRefund, createPeriodRefundRequest, approvePeriodRefund,
} from "@/services/finance-refund.service";

const TAG = `int_pre_${Date.now().toString(36)}`;
let categoryId: string;
let campusId: string;
let studentId: string;
let courseId: string;
let textbookId: string;
let orderId: string;
let orderItemId: string;
let p1Id: string;
let p2Id: string;
let refundIdConsumedTry: string;
let approverId: string;

beforeAll(async () => {
  const cat = await prisma.courseCategory.findFirst({ where: { deletedAt: null } });
  const camp = await prisma.campus.findFirst();
  const u = await prisma.user.findFirst({ where: { username: "admin" } });
  if (!cat || !camp || !u) throw new Error("缺 cat/campus/admin user");
  categoryId = cat.id; campusId = camp.id; approverId = u.id;

  const stu = await prisma.student.create({ data: { name: `[${TAG}] s`, gender: 1, mobile: `13${Date.now().toString().slice(-9)}`, campusId } });
  studentId = stu.id;
  const tb = await prisma.goods.create({ data: { name: `[${TAG}] tb`, categoryType: "material", price: 10000, status: 1 } });
  textbookId = tb.id;
  const course = await prisma.course.create({ data: { name: `[${TAG}] c`, categoryId, status: 1 } });
  courseId = course.id;
  const sku = await prisma.courseSku.create({
    data: {
      courseId, name: "p", price: 60000, period: 60, kind: "normal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
          { seqNo: 2, allowedSeasons: "summer", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
        ],
      },
    },
  });
  const order = await prisma.order.create({ data: { no: `O${TAG}`, studentId, campusId, totalPrice: 80000, payPrice: 80000, status: 0, approvalStatus: 0 } });
  orderId = order.id;
  const oi = await prisma.orderItem.create({
    data: { orderId, skuId: sku.id, courseId, courseName: "测试", period: 60, quantity: 1, originalPrice: 80000, payPrice: 80000 },
  });
  orderItemId = oi.id;

  // 第 1 期已消耗（不能退）
  const p1 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 1, season: "spring", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000, textbookGoodsId: tb.id, textbookOriginalPrice: 10000, textbookPaid: 10000,
      consumedHours: 5,
    },
  });
  p1Id = p1.id;

  // 第 2 期未消耗（可退）
  const p2 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 2, season: "summer", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000, textbookGoodsId: tb.id, textbookOriginalPrice: 10000, textbookPaid: 10000,
    },
  });
  p2Id = p2.id;

  // 提供一条 ClassHour 关联 orderItem，approvePeriodRefund 时会扣它的余额
  await prisma.classHour.create({
    data: {
      studentId, campusId, orderId, orderItemId, courseId,
      period: 60, periodRemains: 60, tuition: 80000, tuitionRemains: 80000, unitPrice: 1333,
    },
  });
});

afterAll(async () => {
  await prisma.classHourLedger.deleteMany({ where: { classHour: { orderId } } });
  await prisma.classHour.deleteMany({ where: { orderId } });
  await prisma.refund.deleteMany({ where: { studentId } });
  await prisma.orderItemPeriod.deleteMany({ where: { orderItemId } });
  await prisma.orderItem.deleteMany({ where: { id: orderItemId } });
  await prisma.order.deleteMany({ where: { id: orderId } });
  await prisma.courseSku.deleteMany({ where: { courseId } });
  await prisma.course.deleteMany({ where: { id: courseId } });
  await prisma.goods.deleteMany({ where: { id: textbookId } });
  await prisma.student.deleteMany({ where: { id: studentId } });
  await prisma.$disconnect();
});

describe("previewPeriodRefund 错误路径", () => {
  it("已消耗期 → 抛错", async () => {
    await expect(previewPeriodRefund({
      orderItemId, seqNos: [1],
    })).rejects.toThrow(/已消耗课时/);
  });

  it("seqNo 不存在 → 抛错", async () => {
    await expect(previewPeriodRefund({
      orderItemId, seqNos: [99],
    })).rejects.toThrow(/部分期不存在/);
  });

  it("正常预览第 2 期 → totalAmount=40000", async () => {
    const r = await previewPeriodRefund({ orderItemId, seqNos: [2] });
    expect(r.totalAmount).toBe(40000);
    expect(r.totalHours).toBe(30);
    expect(r.totalTuition).toBe(30000);
    expect(r.totalTextbook).toBe(10000);
  });
});

describe("createPeriodRefundRequest + approvePeriodRefund", () => {
  let refundId: string;

  it("创建 + 审批通过：refundedAt 标记 + ClassHour 扣减", async () => {
    const refund = await createPeriodRefundRequest({ orderItemId, seqNos: [2] });
    refundId = refund.id;
    expect(refund.refundType).toBe(2);
    expect(refund.refundPrice).toBe(40000);
    expect(refund.refundPeriods).toBe(30);

    const result = await approvePeriodRefund(refundId, approverId, "审批通过");
    expect(result.refundAmount).toBe(40000);
    expect(result.refundPeriods).toBe(30);

    const p2 = await prisma.orderItemPeriod.findUnique({ where: { id: p2Id } });
    expect(p2?.refundedAt).not.toBeNull();
    expect(p2?.refundAmount).toBe(40000);

    const ch = await prisma.classHour.findFirst({ where: { orderItemId } });
    expect(ch?.periodRemains).toBe(30); // 60 - 30
  });

  it("重复审批已 approved 的退费 → 抛错", async () => {
    await expect(approvePeriodRefund(refundId, approverId, "")).rejects.toThrow(/仅待审批状态可操作/);
  });

  it("退已退期 → 创建时被拒", async () => {
    await expect(createPeriodRefundRequest({ orderItemId, seqNos: [2] })).rejects.toThrow(/已退费/);
  });

  it("退已消耗期 → 创建时被拒", async () => {
    await expect(createPeriodRefundRequest({ orderItemId, seqNos: [1] })).rejects.toThrow(/已消耗课时/);
  });

  it("尝试审批 refundType=1 的退款（用 approvePeriodRefund） → 抛错", async () => {
    // 模拟：建一个 refundType=1 的 refund，再用 approvePeriodRefund
    const wrong = await prisma.refund.create({
      data: {
        no: `R${TAG}_wrong`, refundType: 1, studentId, courseId, campusId,
        refundPeriods: 5, refundPrice: 5000, approvalStatus: 0, status: 0,
        plan: [],
      },
    });
    refundIdConsumedTry = wrong.id;
    await expect(approvePeriodRefund(wrong.id, approverId, "")).rejects.toThrow(/仅按期退费可走此接口/);
  });
});
