/**
 * P5 双 SKU 体系：rolling 路径完整覆盖
 *  - schema 校验：rolling 期次 allowedSeasons 可空 / seasonal 必填
 *  - 下单：rolling SKU 期次 season=null
 *  - 转期：rolling 期次拒绝 transferPeriod
 *  - 消课：FIFO 按 seqNo
 *  - 优惠政策分摊：rolling 4 期均分
 *  - 退费：rolling 期次正常退
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { calculatePrice } from "@/services/order-price.service";
import { createOrder } from "@/services/order-crud.service";
import { transferPeriod } from "@/services/period-transfer.service";
import { consumePeriodsForOrderItem } from "@/services/class-hour-balance.service";
import { previewPeriodRefund } from "@/services/finance-refund.service";

const TAG = `int_skur_${Date.now().toString(36)}`;
let categoryId: string;
let campusId: string;
let studentId: string;
let courseId: string;
let rollingSkuId: string;   // 4 期×40 课时 不分季节
let seasonalSkuId: string;  // 1 期×30 课时 春秋

const orderIds: string[] = [];

beforeAll(async () => {
  const cat = await prisma.courseCategory.findFirst({ where: { deletedAt: null } });
  const camp = await prisma.campus.findFirst();
  if (!cat || !camp) throw new Error("缺 cat/campus 基础数据");
  categoryId = cat.id;
  campusId = camp.id;

  const stu = await prisma.student.create({
    data: { name: `[${TAG}] s`, gender: 1, mobile: `13${Date.now().toString().slice(-9)}`, campusId },
  });
  studentId = stu.id;

  const course = await prisma.course.create({ data: { name: `[${TAG}] c`, categoryId, status: 1 } });
  courseId = course.id;

  // rolling SKU：4 期×40 = 160 课时；allowedSeasons 空字符串
  const rolling = await prisma.courseSku.create({
    data: {
      courseId,
      name: `[${TAG}] rolling-160`,
      price: 96000,
      period: 160,
      kind: "normal",
      seasonality: "rolling",
      periodTemplates: {
        create: [1, 2, 3, 4].map((n) => ({
          seqNo: n,
          allowedSeasons: "",
          periodHours: 40,
          tuition: 24000,
          textbookGoodsId: null,
          textbookPrice: 0,
        })),
      },
    },
  });
  rollingSkuId = rolling.id;

  // seasonal 对照组
  const season = await prisma.courseSku.create({
    data: {
      courseId,
      name: `[${TAG}] seasonal-spring`,
      price: 30000,
      period: 30,
      kind: "normal",
      seasonality: "seasonal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring,autumn", periodHours: 30, tuition: 30000, textbookGoodsId: null, textbookPrice: 0 },
        ],
      },
    },
  });
  seasonalSkuId = season.id;
});

afterAll(async () => {
  // 测试制造的订单 + SKU + 学生 + 课程 全部清掉，避免污染（按 FK 倒序）
  for (const id of orderIds) {
    const classHours = await prisma.classHour.findMany({ where: { orderId: id }, select: { id: true } });
    const chIds = classHours.map((c) => c.id);
    if (chIds.length > 0) {
      await prisma.classHourLedger.deleteMany({ where: { classHourId: { in: chIds } } });
    }
    await prisma.classHour.deleteMany({ where: { orderId: id } });
    const payments = await prisma.payment.findMany({ where: { orderId: id }, select: { id: true } });
    const payIds = payments.map((p) => p.id);
    if (payIds.length > 0) {
      await prisma.refund.deleteMany({ where: { paymentId: { in: payIds } } });
    }
    await prisma.payment.deleteMany({ where: { orderId: id } });
    await prisma.orderItemPeriod.deleteMany({ where: { orderItem: { orderId: id } } });
    await prisma.orderItem.deleteMany({ where: { orderId: id } });
    await prisma.order.delete({ where: { id } }).catch(() => {});
  }
  await prisma.courseSkuPeriodTemplate.deleteMany({ where: { skuId: { in: [rollingSkuId, seasonalSkuId] } } });
  await prisma.courseSku.deleteMany({ where: { id: { in: [rollingSkuId, seasonalSkuId] } } });
  await prisma.course.delete({ where: { id: courseId } }).catch(() => {});
  await prisma.student.delete({ where: { id: studentId } }).catch(() => {});
});

describe("P5.1 schema：rolling SKU 期次允许 allowedSeasons 空", () => {
  it("rolling SKU + 空 allowedSeasons 创建成功", async () => {
    const sku = await prisma.courseSku.findUnique({
      where: { id: rollingSkuId },
      include: { periodTemplates: true },
    });
    expect(sku?.seasonality).toBe("rolling");
    expect(sku?.periodTemplates).toHaveLength(4);
    expect(sku?.periodTemplates.every((t) => t.allowedSeasons === "")).toBe(true);
  });
});

describe("P5.2 calculatePrice：rolling SKU 不要求 season", () => {
  it("rolling 下单 period.season=null", async () => {
    const result = await calculatePrice({
      items: [{
        skuId: rollingSkuId,
        quantity: 1,
        periods: [
          { seqNo: 1 },
          { seqNo: 2 },
          { seqNo: 3 },
          { seqNo: 4 },
        ],
      }],
      goodsItems: [],
      studentId,
      campusId,
      discountPolicyIds: [],
      discountPolicyAmounts: {},
      adjustPrice: 0,
      depositIds: [],
    });
    expect(result.items[0].periods).toHaveLength(4);
    expect(result.items[0].periods.every((p) => p.season === null)).toBe(true);
    expect(result.items[0].periods.every((p) => p.seasonYear === null)).toBe(true);
  });

  it("seasonal SKU 缺 season 抛错", async () => {
    await expect(calculatePrice({
      items: [{
        skuId: seasonalSkuId,
        quantity: 1,
        periods: [{ seqNo: 1 }], // 缺 season
      }],
      goodsItems: [],
      studentId,
      campusId,
      discountPolicyIds: [],
      discountPolicyAmounts: {},
      adjustPrice: 0,
      depositIds: [],
    })).rejects.toThrow(/缺少 season|不在允许集合/);
  });
});

describe("P5.3 createOrder：rolling SKU 落库 season=null", () => {
  it("订单期次 season/seasonYear 写入 null", async () => {
    const order = await createOrder({
      studentId, campusId,
      items: [{
        skuId: rollingSkuId,
        quantity: 1,
        periods: [
          { seqNo: 1 }, { seqNo: 2 }, { seqNo: 3 }, { seqNo: 4 },
        ],
      }],
      goodsItems: [],
      discountPolicyIds: [],
      discountPolicyAmounts: {},
      adjustPrice: 0,
      depositIds: [],
      transferIds: [],
    });
    orderIds.push(order.id);

    const periods = await prisma.orderItemPeriod.findMany({
      where: { orderItem: { orderId: order.id } },
      orderBy: { seqNo: "asc" },
    });
    expect(periods).toHaveLength(4);
    for (const p of periods) {
      expect(p.season).toBeNull();
      expect(p.seasonYear).toBeNull();
      expect(p.periodHours).toBe(40);
    }
  });
});

describe("P5.4 transferPeriod：拒绝 rolling 期次", () => {
  it("rolling 期次调 transferPeriod 抛错", async () => {
    const period = await prisma.orderItemPeriod.findFirst({
      where: { orderItem: { orderId: orderIds[0] }, seqNo: 1 },
    });
    if (!period) throw new Error("找不到测试期次");
    await expect(transferPeriod({
      fromPeriodId: period.id,
      toSeason: "spring",
      toSeasonYear: 2026,
    })).rejects.toThrow(/不分季节|rolling/);
  });
});

describe("P5.5 consumePeriodsForOrderItem：rolling FIFO 按 seqNo", () => {
  it("消 50 课时 → 第 1 期满 + 第 2 期消 10", async () => {
    const item = await prisma.orderItem.findFirst({
      where: { orderId: orderIds[0] },
    });
    if (!item) throw new Error("找不到 orderItem");

    await prisma.$transaction(async (tx) => {
      await consumePeriodsForOrderItem(tx, item.id, 50);
    });

    const periods = await prisma.orderItemPeriod.findMany({
      where: { orderItemId: item.id },
      orderBy: { seqNo: "asc" },
    });
    expect(periods[0].consumedHours).toBe(40);
    expect(periods[1].consumedHours).toBe(10);
    expect(periods[2].consumedHours).toBe(0);
    expect(periods[3].consumedHours).toBe(0);
  });
});

describe("P5.6 优惠政策分摊：rolling 4 期均分（权重均=1）", () => {
  it("减免 100 元在 4 期 rolling 上均分（每期 25 元）", async () => {
    // 创建测试 policy
    const policy = await prisma.discountPolicy.create({
      data: {
        name: `[${TAG}] 100off`,
        type: 1,
        scope: 0,
        value: 10000, // 100 元
        needApproval: false,
        status: 1,
        approverType: 1,
      },
    });

    const result = await calculatePrice({
      items: [{
        skuId: rollingSkuId,
        quantity: 1,
        periods: [{ seqNo: 1 }, { seqNo: 2 }, { seqNo: 3 }, { seqNo: 4 }],
      }],
      goodsItems: [],
      studentId,
      campusId,
      discountPolicyIds: [policy.id],
      discountPolicyAmounts: {},
      adjustPrice: 0,
      depositIds: [],
    });

    const periods = result.items[0].periods;
    // 4 期均分 100 元 → 每期 25 元
    expect(periods.every((p) => Math.abs(p.tuitionDiscount - 2500) <= 1)).toBe(true);
    const totalDiscount = periods.reduce((s, p) => s + p.tuitionDiscount, 0);
    expect(totalDiscount).toBe(10000);

    await prisma.discountPolicy.delete({ where: { id: policy.id } });
  });
});

describe("P5.7 期次退费：rolling 第 3 期未消可整期退", () => {
  it("preview 返回期明细 + 合计金额", async () => {
    const item = await prisma.orderItem.findFirst({
      where: { orderId: orderIds[0] },
    });
    if (!item) throw new Error("找不到 orderItem");

    const preview = await previewPeriodRefund({
      orderItemId: item.id,
      seqNos: [3],
    });
    expect(preview.totalAmount).toBeGreaterThanOrEqual(0);
    expect(preview.periods).toHaveLength(1);
    expect(preview.periods[0].seqNo).toBe(3);
  });

  it("已消耗课时的期不能退（第 1 期已消 40）", async () => {
    const item = await prisma.orderItem.findFirst({
      where: { orderId: orderIds[0] },
    });
    if (!item) throw new Error("找不到 orderItem");

    await expect(previewPeriodRefund({
      orderItemId: item.id,
      seqNos: [1],
    })).rejects.toThrow(/已消耗课时/);
  });
});
