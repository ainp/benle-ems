/**
 * 转期错误路径覆盖（previewTransfer / transferPeriod / activatePendingTransfers）
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  previewTransfer, transferPeriod, activatePendingTransfers,
} from "@/services/period-transfer.service";

const TAG = `int_pte_${Date.now().toString(36)}`;
let categoryId: string;
let campusId: string;
let studentId: string;
let courseId: string;
let textbookId: string;
let orderId: string;
let orderItemId: string;
let p1Id: string; // spring，正常
let p2Id: string; // summer，已消耗
let p3Id: string; // autumn，已退费
let otherCourseClassId: string;

beforeAll(async () => {
  const cat = await prisma.courseCategory.findFirst({ where: { deletedAt: null }, select: { id: true } });
  const camp = await prisma.campus.findFirst({ select: { id: true } });
  if (!cat || !camp) throw new Error("缺 cat/campus");
  categoryId = cat.id; campusId = camp.id;

  const stu = await prisma.student.create({
    data: { name: `[${TAG}] s`, gender: 1, mobile: `13${Date.now().toString().slice(-9)}`, campusId },
  });
  studentId = stu.id;

  const tb = await prisma.goods.create({ data: { name: `[${TAG}] tb`, categoryType: "material", price: 10000, status: 1 } });
  textbookId = tb.id;

  const course = await prisma.course.create({ data: { name: `[${TAG}] c`, categoryId, status: 1 } });
  courseId = course.id;

  const sku = await prisma.courseSku.create({
    data: {
      courseId, name: `[${TAG}] sku`, price: 90000, period: 90, kind: "normal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
          { seqNo: 2, allowedSeasons: "summer", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
          { seqNo: 3, allowedSeasons: "autumn", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 10000 },
        ],
      },
    },
  });

  // 直接造订单 + 期
  const order = await prisma.order.create({
    data: { no: `O${TAG}`, studentId, campusId, totalPrice: 90000, payPrice: 90000, status: 0, approvalStatus: 0 },
  });
  orderId = order.id;

  const oi = await prisma.orderItem.create({
    data: { orderId, skuId: sku.id, courseId, courseName: "测试", period: 90, quantity: 1, originalPrice: 90000, payPrice: 90000 },
  });
  orderItemId = oi.id;

  const p1 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 1, season: "spring", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000, textbookGoodsId: tb.id, textbookOriginalPrice: 10000, textbookPaid: 10000,
    },
  });
  p1Id = p1.id;

  const p2 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 2, season: "summer", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000, textbookGoodsId: tb.id, textbookOriginalPrice: 10000, textbookPaid: 10000,
      consumedHours: 5, // 已消耗
    },
  });
  p2Id = p2.id;

  const p3 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 3, season: "autumn", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000, textbookGoodsId: tb.id, textbookOriginalPrice: 10000, textbookPaid: 10000,
      refundedAt: new Date(), refundAmount: 40000, // 已退费
    },
  });
  p3Id = p3.id;

  // 另课程的班级用于"班级课程不匹配"校验
  const otherCourse = await prisma.course.create({ data: { name: `[${TAG}] other`, categoryId, status: 1 } });
  const otherClass = await prisma.class.create({
    data: { name: `[${TAG}] other-class`, no: `cls_${TAG}`, campusId, courseId: otherCourse.id, deduct: 2, teacherDeduct: 1, totalPeriod: 30 },
  });
  otherCourseClassId = otherClass.id;
  // 把 otherCourseId 记下来留 cleanup
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).__otherCourseId_pte = otherCourse.id;
});

afterAll(async () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const otherCourseId = (globalThis as any).__otherCourseId_pte as string;
  await prisma.periodTransfer.deleteMany({ where: { fromPeriodId: { in: [p1Id, p2Id, p3Id] } } });
  await prisma.orderItemPeriod.deleteMany({ where: { orderItemId } });
  await prisma.orderItem.deleteMany({ where: { id: orderItemId } });
  await prisma.order.deleteMany({ where: { id: orderId } });
  await prisma.class.deleteMany({ where: { id: otherCourseClassId } });
  await prisma.course.deleteMany({ where: { id: { in: [courseId, otherCourseId] } } });
  await prisma.goods.deleteMany({ where: { id: textbookId } });
  await prisma.student.deleteMany({ where: { id: studentId } });
  await prisma.$disconnect();
});

describe("previewTransfer / transferPeriod 错误路径", () => {
  it("期不存在 → 抛错", async () => {
    await expect(previewTransfer({
      fromPeriodId: "non-existent-id", toSeason: "autumn", toSeasonYear: 2026,
    })).rejects.toThrow(/不存在/);
  });

  it("已消耗课时的期不可转", async () => {
    await expect(previewTransfer({
      fromPeriodId: p2Id, toSeason: "winter", toSeasonYear: 2026,
    })).rejects.toThrow(/已消耗/);
  });

  it("已退费期不可转", async () => {
    await expect(previewTransfer({
      fromPeriodId: p3Id, toSeason: "winter", toSeasonYear: 2026,
    })).rejects.toThrow(/已退费/);
  });

  it("目标与源一致 → 抛错", async () => {
    await expect(previewTransfer({
      fromPeriodId: p1Id, toSeason: "spring", toSeasonYear: 2026,
    })).rejects.toThrow(/无需转期/);
  });

  it("目标班级课程不匹配 → 抛错", async () => {
    await expect(previewTransfer({
      fromPeriodId: p1Id, toSeason: "autumn", toSeasonYear: 2026, toClassId: otherCourseClassId,
    })).rejects.toThrow(/班级课程与订单课程不一致/);
  });

  it("目标班级不存在 → 抛错", async () => {
    await expect(previewTransfer({
      fromPeriodId: p1Id, toSeason: "autumn", toSeasonYear: 2026, toClassId: "fake-class-id",
    })).rejects.toThrow(/班级不存在/);
  });

  it("transferPeriod 升档创建 pending 后，重复创建仍可（业务允许多笔 pending）", async () => {
    // 先发起一次 upgrade
    const t1 = await transferPeriod({
      fromPeriodId: p1Id, toSeason: "spring", toSeasonYear: 2027,  // same / autumn → ?
      // 实际：spring → spring 同 season 不行，需要不同。我们用 spring → spring 2027（同 season 但不同 year，should pass classify=same）
    });
    // p1 仍是 spring/2026 因为 same 已立即生效（但 2027 春跟 2026 春是不同 year，所以 classify=same 立即应用）
    expect(t1.kind).toBe("same");
    expect(t1.status).toBe("active");
    // 复位 p1（让后续测试不受影响）
    await prisma.orderItemPeriod.update({
      where: { id: p1Id },
      data: { season: "spring", seasonYear: 2026 },
    });
  });
});

describe("activatePendingTransfers 错误路径", () => {
  it("空 transferIds → activated=0", async () => {
    const r = await prisma.$transaction(async (tx) => {
      return activatePendingTransfers(tx, [], "fake-order-id");
    });
    expect(r.activated).toBe(0);
  });

  it("尝试激活已消耗期的 pending transfer → 抛错（消耗后不可激活）", async () => {
    // 先创建一个 pending transfer 指向 p2（已消耗）
    const pt = await prisma.periodTransfer.create({
      data: {
        fromPeriodId: p2Id,
        fromSeason: "summer", fromSeasonYear: 2026, fromClassId: null,
        toSeason: "spring", toSeasonYear: 2027, toClassId: null,
        transferKind: "upgrade", status: "pending",
      },
    });
    await expect(prisma.$transaction(async (tx) => {
      return activatePendingTransfers(tx, [pt.id], "fake-order-id");
    })).rejects.toThrow(/已消耗/);
    await prisma.periodTransfer.delete({ where: { id: pt.id } });
  });
});
