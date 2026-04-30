/**
 * 集成测试：OrderItemPeriod 按期消耗 + 教材首次确认
 * 直接调 consumePeriodsForOrderItem / revertPeriodsForOrderItem，
 * 不走完整考勤流程（那个由 e2e/full-journey 覆盖）。
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { consumePeriodsForOrderItem, revertPeriodsForOrderItem } from "@/services/class-hour-balance.service";

const TAG = `int_pc_${Date.now().toString(36)}`;
let orderItemId: string;
let periodIds: string[] = [];
let cleanupOrderId: string;
let cleanupCourseId: string;
let cleanupSkuId: string;
let cleanupTbId: string;
let cleanupStudentId: string;

beforeAll(async () => {
  const cat = await prisma.courseCategory.findFirst({ where: { deletedAt: null }, select: { id: true } });
  const campus = await prisma.campus.findFirst({ select: { id: true } });
  if (!cat || !campus) throw new Error("缺少 category/campus");

  const tb = await prisma.goods.create({ data: { name: `[${TAG}] tb`, categoryType: "material", price: 10000, status: 1 } });
  cleanupTbId = tb.id;
  const course = await prisma.course.create({ data: { name: `[${TAG}] c`, categoryId: cat.id, status: 1 } });
  cleanupCourseId = course.id;
  const sku = await prisma.courseSku.create({
    data: {
      courseId: course.id, name: "p", price: 1, period: 60, kind: "normal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
          { seqNo: 2, allowedSeasons: "summer", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
        ],
      },
    },
  });
  cleanupSkuId = sku.id;
  const stu = await prisma.student.create({ data: { name: `[${TAG}] s`, gender: 1, mobile: `13${Date.now().toString().slice(-9)}`, campusId: campus.id } });
  cleanupStudentId = stu.id;

  // 直接造一条 Order/OrderItem/OrderItemPeriod
  const order = await prisma.order.create({
    data: {
      no: `O${TAG}`,
      studentId: stu.id, campusId: campus.id,
      totalPrice: 80000, payPrice: 80000, status: 0, approvalStatus: 0,
    },
  });
  cleanupOrderId = order.id;
  const oi = await prisma.orderItem.create({
    data: {
      orderId: order.id, skuId: sku.id, courseId: course.id,
      courseName: "测试", period: 60, quantity: 1, originalPrice: 80000, payPrice: 80000,
    },
  });
  orderItemId = oi.id;
  const p1 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId: oi.id, seqNo: 1, season: "spring", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000,
      textbookGoodsId: tb.id, textbookOriginalPrice: 10000, textbookPaid: 10000,
    },
  });
  const p2 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId: oi.id, seqNo: 2, season: "summer", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000,
      textbookGoodsId: tb.id, textbookOriginalPrice: 10000, textbookPaid: 10000,
    },
  });
  periodIds = [p1.id, p2.id];
});

afterAll(async () => {
  await prisma.orderItemPeriod.deleteMany({ where: { orderItemId } });
  await prisma.orderItem.deleteMany({ where: { id: orderItemId } });
  await prisma.order.deleteMany({ where: { id: cleanupOrderId } });
  await prisma.courseSkuPeriodTemplate.deleteMany({ where: { skuId: cleanupSkuId } });
  await prisma.courseSku.deleteMany({ where: { id: cleanupSkuId } });
  await prisma.course.deleteMany({ where: { id: cleanupCourseId } });
  await prisma.goods.deleteMany({ where: { id: cleanupTbId } });
  await prisma.student.deleteMany({ where: { id: cleanupStudentId } });
  await prisma.$disconnect();
});

describe("consumePeriodsForOrderItem", () => {
  it("消耗 5 课时 → 第 1 期 consumedHours=5、textbookRevenueRecognized=true", async () => {
    await prisma.$transaction(async (tx) => {
      await consumePeriodsForOrderItem(tx, orderItemId, 5);
    });
    const ps = await prisma.orderItemPeriod.findMany({ where: { orderItemId }, orderBy: { seqNo: "asc" } });
    expect(ps[0].consumedHours).toBe(5);
    expect(ps[0].textbookRevenueRecognized).toBe(true);
    expect(ps[0].textbookRecognizedAt).not.toBeNull();
    expect(ps[1].consumedHours).toBe(0);
    expect(ps[1].textbookRevenueRecognized).toBe(false);
  });

  it("继续消耗 30 课时 → 第 1 期满（30），溢出 5 课时进入第 2 期 → 第 2 期首次确认", async () => {
    await prisma.$transaction(async (tx) => {
      await consumePeriodsForOrderItem(tx, orderItemId, 30);
    });
    const ps = await prisma.orderItemPeriod.findMany({ where: { orderItemId }, orderBy: { seqNo: "asc" } });
    expect(ps[0].consumedHours).toBe(30);
    expect(ps[1].consumedHours).toBe(5);
    expect(ps[1].textbookRevenueRecognized).toBe(true);
  });

  it("revertPeriodsForOrderItem 回滚 8 → 倒序减：第 2 期 5→0，再从第 1 期减 3", async () => {
    await prisma.$transaction(async (tx) => {
      await revertPeriodsForOrderItem(tx, orderItemId, 8);
    });
    const ps = await prisma.orderItemPeriod.findMany({ where: { orderItemId }, orderBy: { seqNo: "asc" } });
    expect(ps[1].consumedHours).toBe(0);
    expect(ps[0].consumedHours).toBe(27);
    // 保守策略：textbookRevenueRecognized 不撤销
    expect(ps[0].textbookRevenueRecognized).toBe(true);
    expect(ps[1].textbookRevenueRecognized).toBe(true);
  });

  it("消耗 0 / 负数应短路", async () => {
    const before = await prisma.orderItemPeriod.findMany({ where: { orderItemId }, orderBy: { seqNo: "asc" } });
    await prisma.$transaction(async (tx) => {
      await consumePeriodsForOrderItem(tx, orderItemId, 0);
      await consumePeriodsForOrderItem(tx, orderItemId, -3);
      await revertPeriodsForOrderItem(tx, orderItemId, 0);
    });
    const after = await prisma.orderItemPeriod.findMany({ where: { orderItemId }, orderBy: { seqNo: "asc" } });
    expect(after[0].consumedHours).toBe(before[0].consumedHours);
    expect(after[1].consumedHours).toBe(before[1].consumedHours);
  });
});
