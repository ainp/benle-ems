/**
 * v3.7.1 一致性修复：补差订单 status 0→5 支付即激活转期（不等 T+1 对账）
 *
 * 测试用例：
 *  T1. createOfflinePayment（offline 凭证提交）触发 partial transfer activate
 *  T2. simulatePaymentSuccess（模拟在线支付）触发 whole transfer activate（无 partial 数据更简单）
 *  T3. 幂等：补差订单已支付激活后，reviewOfflinePayment 再调 hook 不重复处理
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { transferPeriod } from "@/services/period-transfer.service";
import { createOfflinePayment, simulatePaymentSuccess, reviewOfflinePayment } from "@/services/finance-payment.service";

const TAG = `actpay_${Date.now().toString(36)}`;

let campusId: string;
let categoryId: string;
let courseId: string;
let textbookId: string;
let skuId: string;
let studentId: string;
let orderId: string;
let orderItemId: string;
let p1Id: string; // spring 30/4 待 partial 转期
let p2Id: string; // autumn ref
let testUserId: string;
let t1UpgradeOrderId: string; // T1 创建的补差订单 id，T3 共用

beforeAll(async () => {
  const cat = await prisma.courseCategory.findFirst({ where: { deletedAt: null } });
  const camp = await prisma.campus.findFirst();
  const admin = await prisma.user.findFirst({ where: { username: "admin" } });
  if (!cat || !camp || !admin) throw new Error("缺 cat/campus/admin");
  categoryId = cat.id; campusId = camp.id; testUserId = admin.id;

  const stu = await prisma.student.create({
    data: { name: `[${TAG}] s`, gender: 1, mobile: `137${Date.now().toString().slice(-8)}`, campusId },
  });
  studentId = stu.id;

  const tb = await prisma.goods.create({ data: { name: `[${TAG}] tb`, categoryType: "material", price: 0, status: 1 } });
  textbookId = tb.id;
  const course = await prisma.course.create({ data: { name: `[${TAG}] c`, categoryId, status: 1 } });
  courseId = course.id;

  const sku = await prisma.courseSku.create({
    data: {
      courseId, name: `[${TAG}] sku`, price: 60000, period: 60, kind: "normal", seasonality: "seasonal",
      periodTemplates: {
        create: [
          { seqNo: 1, allowedSeasons: "spring", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 0 },
          { seqNo: 2, allowedSeasons: "autumn", periodHours: 30, tuition: 30000, textbookGoodsId: tb.id, textbookPrice: 0 },
        ],
      },
    },
  });
  skuId = sku.id;

  const order = await prisma.order.create({
    data: { no: `O${TAG}`, studentId, campusId, totalPrice: 60000, payPrice: 60000, status: 10, approvalStatus: 1, remark: TAG },
  });
  orderId = order.id;

  const oi = await prisma.orderItem.create({
    data: { orderId, skuId, courseId, courseName: `[${TAG}] c`, period: 60, quantity: 1, originalPrice: 60000, payPrice: 60000 },
  });
  orderItemId = oi.id;

  await prisma.payment.create({
    data: { no: `P${TAG}`, orderId, payMethod: "offline", subChannel: "pos", price: 60000, status: 10, reviewStatus: 2 },
  });
  await prisma.classHour.create({
    data: { studentId, courseId, campusId, orderItemId, orderId, period: 60, periodRemains: 56, tuition: 60000, tuitionRemains: Math.floor(60000 * 56 / 60), unitPrice: 1000 },
  });

  const p1 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 1, season: "spring", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000,
      textbookGoodsId: textbookId, textbookOriginalPrice: 0, textbookPaid: 0,
      consumedHours: 4, textbookRevenueRecognized: true, textbookRecognizedAt: new Date(),
    },
  });
  p1Id = p1.id;

  const p2 = await prisma.orderItemPeriod.create({
    data: {
      orderItemId, seqNo: 2, season: "autumn", seasonYear: 2026, periodHours: 30,
      tuitionOriginal: 30000, tuition: 30000,
      textbookGoodsId: textbookId, textbookOriginalPrice: 0, textbookPaid: 0,
    },
  });
  p2Id = p2.id;
});

afterAll(async () => {
  await prisma.refund.deleteMany({ where: { studentId } });
  await prisma.periodTransfer.deleteMany({ where: { fromPeriodId: { in: [p1Id, p2Id] } } });
  // 删该 student 下所有非主订单（含 transfer 创建的补差订单）
  const allOrders = await prisma.order.findMany({ where: { studentId }, select: { id: true } });
  for (const o of allOrders) {
    if (o.id === orderId) continue;
    await prisma.orderStatusLog.deleteMany({ where: { orderId: o.id } });
    await prisma.payment.deleteMany({ where: { orderId: o.id } });
    await prisma.orderItem.deleteMany({ where: { orderId: o.id } });
    await prisma.order.deleteMany({ where: { id: o.id } });
  }
  await prisma.orderStatusLog.deleteMany({ where: { orderId } });
  await prisma.classHourLedger.deleteMany({ where: { classHour: { orderId } } });
  await prisma.classHour.deleteMany({ where: { orderId } });
  await prisma.agreement.deleteMany({ where: { orderId } });
  await prisma.orderItemPeriod.deleteMany({ where: { orderItemId } });
  await prisma.orderItem.deleteMany({ where: { id: orderItemId } });
  await prisma.payment.deleteMany({ where: { orderId } });
  await prisma.order.deleteMany({ where: { id: orderId } });
  await prisma.courseSku.deleteMany({ where: { id: skuId } });
  await prisma.course.deleteMany({ where: { id: courseId } });
  await prisma.goods.deleteMany({ where: { id: textbookId } });
  await prisma.student.deleteMany({ where: { id: studentId } });
  await prisma.$disconnect();
});

describe("v3.7.1 status=5 支付即激活转期", () => {
  it("T1. createOfflinePayment 触发 partial transfer activate（不等对账）", async () => {
    // 1. 发起 partial transfer：spring(4) → autumn → upgrade 补差订单
    const transferResult = await transferPeriod({
      fromPeriodId: p1Id, toSeason: "autumn", toSeasonYear: 2026,
      operatorId: testUserId, note: "T1 partial",
    });
    expect(transferResult.splitMode).toBe("partial");
    expect(transferResult.status).toBe("pending");
    expect("upgradeOrder" in transferResult && transferResult.upgradeOrder).toBeTruthy();
    const upgradeOrderId = "upgradeOrder" in transferResult ? transferResult.upgradeOrder!.id : "";
    t1UpgradeOrderId = upgradeOrderId;

    // 2. 客户对补差订单走 offline 支付
    await createOfflinePayment({
      orderId: upgradeOrderId,
      subChannel: "pos",
      proofImages: ["test-proof.png"],
      proofRemark: `${TAG} T1 offline pay`,
    });

    // 3. 验证 transfer 已 active（不需要财务对账）+ 副作用全部触发
    const transfer = await prisma.periodTransfer.findFirst({
      where: { fromPeriodId: p1Id },
      orderBy: { createdAt: "desc" },
    });
    expect(transfer?.status).toBe("active"); // 关键断言：支付即激活
    expect(transfer?.newPeriodId).not.toBeNull(); // 新期已建立

    // 4. 验证原期 P1 已缩水
    const p1After = await prisma.orderItemPeriod.findUnique({ where: { id: p1Id } });
    expect(p1After?.periodHours).toBe(4); // 30→4
    expect(p1After?.originPeriodHours).toBe(30);
    expect(p1After?.classId).toBeNull();

    // 5. 验证新期已建立 + 合同
    const newPeriod = await prisma.orderItemPeriod.findUnique({ where: { id: transfer!.newPeriodId! } });
    expect(newPeriod?.season).toBe("autumn");
    expect(newPeriod?.periodHours).toBe(30);
    expect(newPeriod?.transferredFromPeriodId).toBe(p1Id);

    // 补差订单仍是 status=5（已支付待对账）— 这条不变
    const upOrder = await prisma.order.findUnique({ where: { id: upgradeOrderId } });
    expect(upOrder?.status).toBe(5);
  });

  it("T3. 幂等：再调 reviewOfflinePayment 通过对账不重复处理已 active 的 transfer", async () => {
    expect(t1UpgradeOrderId).toBeTruthy();
    const upPayment = await prisma.payment.findUnique({ where: { orderId: t1UpgradeOrderId } });
    expect(upPayment?.status).toBe(5);

    // 财务对账通过 → status 5→10（reviewStatus=2 = 通过）
    await reviewOfflinePayment(upPayment!.id, { reviewStatus: 2, reviewComment: "T3 idempotent" }, testUserId);

    // transfer 仍是 active（没被重复激活）
    const transfer = await prisma.periodTransfer.findFirst({
      where: { fromPeriodId: p1Id },
      orderBy: { createdAt: "desc" },
    });
    expect(transfer?.status).toBe("active");

    // upgrade 订单 status=10
    const upOrderAfter = await prisma.order.findUnique({ where: { id: t1UpgradeOrderId } });
    expect(upOrderAfter?.status).toBe(10);
  });
});
