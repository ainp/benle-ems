#!/usr/bin/env node
// 修复存量「审批被拒+已扣款」死锁订单
//
// 背景：cd2ae74 + 71466bb 修复了三路径 0→5 + 销售支付入口拦截，但 rejectOrder「已扣款」分支
// 之前仅标 Payment.reviewStatus=3 + outbox 告警，没有生成可操作的 Refund 工单。
// 财务面对这类订单（status=5 + approvalStatus=3 + reviewStatus=3）既无法对账（reviewStatus=3 已是终态）
// 也无法退款（整单退要求 status=10）。本次修复在 rejectOrder 里自动建 Refund(refundType=5)，
// 本脚本扫存量未建工单的订单一次性补建。
//
// 默认 DRY_RUN：仅列出受影响订单。设 APPLY=1 执行真实补建。
//
// 用法：
//   docker exec app-claude node scripts/repair-approval-rejected-deadlocks.mjs           # 只读盘点
//   docker exec app-claude env APPLY=1 node scripts/repair-approval-rejected-deadlocks.mjs # 真实补建

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
const APPLY = process.env.APPLY === "1";

function genRefundNo() {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  return `R${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

async function main() {
  console.log(`\n=== 审批被拒+已扣款 死锁存量修复（${APPLY ? "APPLY" : "DRY_RUN"}）===\n`);

  // 找所有 status=5 + approvalStatus=3 的订单
  const candidates = await prisma.order.findMany({
    where: { status: 5, approvalStatus: 3 },
    include: {
      payment: { select: { id: true, status: true, payMethod: true, channelOrderNo: true, price: true, reviewStatus: true } },
      items: { select: { courseId: true }, take: 1 },
      approval: { select: { approverUserId: true, approverComment: true } },
    },
  });

  if (candidates.length === 0) {
    console.log("✅ 没有死锁订单，无需修复");
    return;
  }

  console.log(`发现 ${candidates.length} 单候选\n`);

  const toRepair = [];
  for (const order of candidates) {
    const issues = [];
    if (!order.payment) issues.push("payment 缺失");
    else if (order.payment.status !== 10) issues.push(`payment.status=${order.payment.status} (期望 10)`);
    else if (order.payment.reviewStatus !== 3) issues.push(`payment.reviewStatus=${order.payment.reviewStatus} (期望 3)`);

    // 是否已有 refundType=5 工单
    let existing = null;
    if (order.payment) {
      existing = await prisma.refund.findFirst({
        where: { paymentId: order.payment.id, refundType: 5, approvalStatus: { in: [0, 1] } },
        select: { id: true, no: true, approvalStatus: true },
      });
    }

    console.log(
      `${existing ? "⏭️ " : "🔧"} ${order.no} (${order.id}) ` +
      `pm=${order.payment?.payMethod ?? "?"} amount=¥${(order.payment?.price ?? 0) / 100} ` +
      `${existing ? `existing-refund=${existing.no}` : "no-refund"} ` +
      `${issues.length ? `issues=[${issues.join(",")}]` : ""}`,
    );

    if (!existing && issues.length === 0 && order.payment) {
      toRepair.push({ order, payment: order.payment, approval: order.approval });
    }
  }

  console.log(`\n待补建 ${toRepair.length} 单工单\n`);

  if (!APPLY) {
    console.log("[DRY_RUN] 未实际修改。设 APPLY=1 执行真实补建。");
    return;
  }

  let success = 0;
  for (const { order, payment, approval } of toRepair) {
    try {
      const comment = approval?.approverComment ?? "（历史审批拒绝，原因未记录）";
      await prisma.refund.create({
        data: {
          no: genRefundNo(),
          refundType: 5,
          paymentId: payment.id,
          studentId: order.studentId,
          courseId: order.items[0]?.courseId ?? null,
          campusId: order.campusId,
          refundPrice: payment.price,
          reason: `订单审批被拒，需退还客户已付款（存量补建）：${comment}`,
          approvalStatus: 0,
          operatorId: approval?.approverUserId ?? null,
          status: 0,
          plan: {
            mode: "approval_rejected",
            orderId: order.id,
            orderNo: order.no,
            paymentId: payment.id,
            payMethod: payment.payMethod ?? "unknown",
            channelOrderNo: payment.channelOrderNo,
            approverComment: comment,
            repairedAt: new Date().toISOString(),
          },
        },
      });
      console.log(`  ✅ ${order.no} 已补建退款工单`);
      success++;
    } catch (e) {
      console.error(`  ❌ ${order.no} 补建失败:`, e instanceof Error ? e.message : e);
    }
  }
  console.log(`\n=== 完成：${success}/${toRepair.length} 补建成功 ===`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
