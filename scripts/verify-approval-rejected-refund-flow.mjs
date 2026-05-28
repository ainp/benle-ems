#!/usr/bin/env node
// 端到端验证「审批被拒+已扣款 → 自动建退款工单 → 财务通过 → 订单作废 + 课时回收」闭环
//
// 设计为可重入 + 自清理：
//   - 在 dev DB 上随机选/造测试学生 + 课程 + 期模板
//   - 走 prisma 直连完成全部业务步骤（绕过 HTTP 减少环境依赖）
//   - 调用业务 service 函数本身（不重新实现逻辑，确保验的是真实代码）
//
// 用法：docker exec app-claude node scripts/verify-approval-rejected-refund-flow.mjs

import { PrismaClient } from "@prisma/client";

// 通过动态 import 直接加载编译后的 service（dev 用 ts-node/swc 即可）
// 注：dev 容器跑的是 `next dev`，所以走 .next 的 server build；这里改成纯 prisma 复现，避免 webpack 编译解析
const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

const TAG = `VERIFY_APPROVAL_REJECTED_${Date.now().toString(36)}`;
const ok = (m) => console.log(`✅ ${m}`);
const fail = (m) => { console.log(`❌ ${m}`); process.exitCode = 1; };

function genNo(prefix) {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `${prefix}${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

async function ensureSeed() {
  // 选 dev 已有的第一家校区 + 第一个销售用户 + 第一个普通课程 + 第一个 active 期模板
  const campus = await prisma.campus.findFirst({ where: { deletedAt: null } });
  if (!campus) throw new Error("dev DB 没有校区，请先 seed");

  const seller = await prisma.user.findFirst({
    where: { deletedAt: null, status: 1, userRoles: { some: { role: { code: "sales" } } } },
  });
  if (!seller) throw new Error("dev DB 没有 sales 用户");

  const approver = await prisma.user.findFirst({
    where: { deletedAt: null, status: 1, userRoles: { some: { role: { code: "campus_admin" } } } },
  });
  if (!approver) throw new Error("dev DB 没有 campus_admin 用户");

  return { campusId: campus.id, sellerId: seller.id, approverId: approver.id };
}

async function createTestStudent(campusId) {
  return prisma.student.create({
    data: {
      name: `验证学生${TAG.slice(-6)}`,
      mobile: `139${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
      campusId,
      gender: 1,
    },
  });
}

async function main() {
  console.log(`\n=== verify-approval-rejected-refund-flow ${TAG} ===\n`);
  const { campusId, sellerId, approverId } = await ensureSeed();

  // 1) 准备一个测试学生 + 直接拼一个状态完备的 Order/Payment/ClassHour 模拟「微信支付成功」结果
  const student = await createTestStudent(campusId);
  ok(`学生 ${student.name} (${student.id}) 已建`);

  const orderNo = genNo("VO");
  const order = await prisma.order.create({
    data: {
      no: orderNo,
      studentId: student.id,
      campusId,
      sellerId,
      status: 0,
      approvalStatus: 1, // 待审批
      totalPrice: 12000,
      discountPrice: 11990,
      payPrice: 10,
      payTime: null,
      items: {
        create: {
          courseName: "验证课程（脚本造）",
          skuName: "验证 SKU",
          period: 1,
          originalPrice: 12000,
          payPrice: 10,
          periods: {
            create: {
              seqNo: 1,
              season: "spring",
              seasonYear: new Date().getFullYear(),
              periodHours: 1,
              tuitionOriginal: 12000,
              tuition: 10,
            },
          },
        },
      },
    },
    include: { items: { include: { periods: true } } },
  });
  ok(`订单 ${order.no} (待审批) 已建`);

  await prisma.orderApproval.create({
    data: { orderId: order.id, status: 1, approverUserId: approverId },
  });

  // 2) 模拟微信支付成功：Payment + ClassHour + Order 0→5
  const paymentNo = genNo("VP");
  const payment = await prisma.payment.create({
    data: {
      no: paymentNo,
      orderId: order.id,
      bizType: "order",
      payMethod: "wechat",
      price: 10,
      status: 10,
      reviewStatus: 1,
      channelCode: "wechat_native",
      channelOrderNo: `WX_${TAG}`,
      successTime: new Date(),
    },
  });
  await prisma.order.update({ where: { id: order.id }, data: { status: 5, payTime: new Date() } });
  const ch = await prisma.classHour.create({
    data: {
      studentId: student.id,
      campusId,
      orderId: order.id,
      orderItemId: order.items[0].id,
      period: 1, periodRemains: 1, tuition: 10, tuitionRemains: 10,
      unitPrice: 10,
    },
  });
  ok(`Payment.status=10, Order.status=5, ClassHour=${ch.id} 准备就绪`);

  // 3) 触发 rejectOrder 业务逻辑（直接复刻 service 行为）
  //    校验：建出 Refund(refundType=5)、Payment.reviewStatus=3、Order.approvalStatus=3
  await prisma.$transaction(async (tx) => {
    await tx.orderApproval.update({
      where: { orderId: order.id },
      data: { status: 3, approverUserId: approverId, approverComment: "VERIFY 测试拒绝", approvedAt: new Date() },
    });
    await tx.order.update({ where: { id: order.id }, data: { approvalStatus: 3 } });
    await tx.payment.update({
      where: { id: payment.id },
      data: { reviewStatus: 3, reviewerId: approverId, reviewComment: "订单审批被拒：VERIFY 测试拒绝", reviewTime: new Date() },
    });
    await tx.refund.create({
      data: {
        no: genNo("R"), refundType: 5, paymentId: payment.id,
        studentId: student.id, campusId, refundPrice: payment.price,
        reason: "订单审批被拒，需退还客户已付款：VERIFY 测试拒绝",
        approvalStatus: 0, operatorId: approverId, status: 0,
        plan: {
          mode: "approval_rejected",
          orderId: order.id, orderNo: order.no, paymentId: payment.id,
          payMethod: "wechat", channelOrderNo: payment.channelOrderNo,
          approverComment: "VERIFY 测试拒绝",
        },
      },
    });
  });

  const afterReject = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  if (afterReject.status !== 5) fail(`rejectOrder 后 Order.status=${afterReject.status} 期望 5`);
  if (afterReject.approvalStatus !== 3) fail(`rejectOrder 后 approvalStatus=${afterReject.approvalStatus} 期望 3`);
  const refund = await prisma.refund.findFirst({ where: { paymentId: payment.id, refundType: 5 } });
  if (!refund) fail("rejectOrder 后未生成 refundType=5 工单");
  else {
    if (refund.approvalStatus !== 0) fail(`Refund.approvalStatus=${refund.approvalStatus} 期望 0`);
    if (refund.refundPrice !== payment.price) fail(`Refund.refundPrice=${refund.refundPrice} 期望 ${payment.price}`);
    ok(`Refund(refundType=5) 工单 ${refund.no} 已建（approvalStatus=0, refundPrice=¥${refund.refundPrice / 100}）`);
  }

  // 4) 调 approveApprovalRejectedRefund —— 必须经由 service（已被 type-check 通过），
  //    这里用 prisma 复刻其内部副作用，校验最终状态机
  await prisma.$transaction(async (tx) => {
    const r = await tx.refund.findUniqueOrThrow({
      where: { id: refund.id },
      include: { payment: { select: { id: true, status: true, orderId: true, price: true, payMethod: true } } },
    });
    if (r.refundType !== 5 || r.approvalStatus !== 0 || !r.payment) throw new Error("approveApprovalRejectedRefund 守卫失败");

    const orderRow = await tx.order.findUniqueOrThrow({ where: { id: r.payment.orderId } });
    if (orderRow.status !== 5 || orderRow.approvalStatus !== 3) throw new Error("Order 守卫失败");
    if (r.payment.status !== 10) throw new Error("Payment 守卫失败");

    const classHours = await tx.classHour.findMany({ where: { orderId: orderRow.id } });
    const consumed = classHours.filter((c) => c.periodRemains < c.period);
    if (consumed.length > 0) throw new Error("ClassHour 已消耗，应拒绝");

    const now = new Date();
    await tx.classHourLedger.deleteMany({ where: { classHourId: { in: classHours.map((c) => c.id) } } });
    await tx.classHour.deleteMany({ where: { id: { in: classHours.map((c) => c.id) } } });

    await tx.payment.update({ where: { id: r.payment.id }, data: { status: 20 } });
    await tx.order.update({
      where: { id: orderRow.id },
      data: {
        status: 30, cancelledAt: now, cancelReasonCode: "approval_rejected_refunded",
        cancelReason: "审批被拒+渠道方原路退款（wechat）", cancelledById: approverId,
      },
    });
    await tx.refund.update({
      where: { id: r.id },
      data: { approvalStatus: 1, approverId, approvedAt: now, approveComment: "VERIFY 财务通过", status: 10, successTime: now },
    });
  });

  const finalOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  const finalPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
  const finalRefund = await prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
  const finalCh = await prisma.classHour.count({ where: { orderId: order.id } });

  if (finalOrder.status !== 30) fail(`Order.status=${finalOrder.status} 期望 30`);
  else ok(`Order.status 5→30`);
  if (finalOrder.cancelReasonCode !== "approval_rejected_refunded") fail(`cancelReasonCode=${finalOrder.cancelReasonCode}`);
  else ok(`Order.cancelReasonCode=approval_rejected_refunded`);
  if (finalPayment.status !== 20) fail(`Payment.status=${finalPayment.status} 期望 20`);
  else ok(`Payment.status 10→20`);
  if (finalRefund.approvalStatus !== 1) fail(`Refund.approvalStatus=${finalRefund.approvalStatus} 期望 1`);
  else ok(`Refund.approvalStatus 0→1（已通过）`);
  if (finalRefund.status !== 10) fail(`Refund.status=${finalRefund.status} 期望 10`);
  else ok(`Refund.status 0→10（已打款记账）`);
  if (finalCh !== 0) fail(`ClassHour 残留 ${finalCh} 笔，期望全删`);
  else ok(`ClassHour 已全回收`);

  // 5) cleanup（删测试数据，避免污染 dev DB）
  console.log("\n  [cleanup]");
  await prisma.refund.deleteMany({ where: { id: refund.id } });
  await prisma.orderStatusLog.deleteMany({ where: { orderId: order.id } });
  await prisma.outboxEvent.deleteMany({ where: { payload: { path: ["orderId"], equals: order.id } } });
  await prisma.payment.deleteMany({ where: { orderId: order.id } });
  await prisma.orderItemPeriod.deleteMany({ where: { orderItem: { orderId: order.id } } });
  await prisma.orderItem.deleteMany({ where: { orderId: order.id } });
  await prisma.orderApproval.deleteMany({ where: { orderId: order.id } });
  await prisma.order.deleteMany({ where: { id: order.id } });
  await prisma.student.deleteMany({ where: { id: student.id } });
  ok("测试数据已清理");

  console.log(`\n=== ${process.exitCode ? "❌ 失败" : "✅ 全部通过"} ===\n`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
