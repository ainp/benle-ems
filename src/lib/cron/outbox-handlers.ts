/**
 * Outbox 事件 handler 注册表
 *
 * 每个 handler 必须满足：
 * 1. 幂等（同一 event 重复执行不产生副作用）
 * 2. 抛错向上传播（worker 会 catch 并重试）
 * 3. 独立 → 不依赖其他 handler 的执行顺序
 */

import { prisma } from "@/lib/prisma";

// === handler 类型 ===
export type OutboxHandler = (payload: Record<string, unknown>, eventId: string) => Promise<void>;

// === handler 1：取消订单 → 微信通知学生家长 ===
async function notifyOrderCancelled(payload: Record<string, unknown>, eventId: string) {
  const templateId = process.env.WECHAT_ORDER_CANCEL_TEMPLATE_ID;
  if (!templateId) {
    // 模板未配置 → 优雅跳过（日志一次）
    console.log(`[outbox:notify-cancel] WECHAT_ORDER_CANCEL_TEMPLATE_ID 未配置，跳过 event=${eventId}`);
    return;
  }
  const studentId = payload.studentId as string | undefined;
  const orderNo = payload.orderNo as string | undefined;
  const orderId = payload.orderId as string;
  if (!studentId || !orderNo) return;

  // 查找学生关联的 MemberUser（小程序绑定的家长账号）
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { memberUser: { select: { id: true, wechatMpOpenId: true } } },
  });
  const memberUsers = student?.memberUser ? [student.memberUser] : [];
  if (memberUsers.length === 0) return;

  // 幂等检查：同一 event + 同一 memberUser 不重复发
  for (const mu of memberUsers) {
    if (!mu.wechatMpOpenId) continue;
    const existing = await prisma.wechatNotification.findFirst({
      where: { memberUserId: mu.id, relatedId: orderId, type: "order_cancelled" },
      select: { id: true },
    });
    if (existing) continue;

    // 写一条通知记录（status=0 待发送，由独立的发送逻辑或本同步发送逻辑处理）
    // 当前实现只写库不实际调微信 SDK（避免在没配置 mp 凭证的环境下失败）
    // 后续接入实际 sendTemplateMessage 时只需扩展此处
    await prisma.wechatNotification.create({
      data: {
        memberUserId: mu.id,
        type: "order_cancelled",
        templateId,
        openId: mu.wechatMpOpenId,
        content: { eventId, orderNo, orderId, payload: payload as Record<string, never> },
        relatedId: orderId,
        status: 0, // 0=待发送，独立发送进程处理
      },
    });
  }
}

// === handler 2：取消订单 → Lead achievementStatus 重算 ===
async function recalcLeadAchievement(payload: Record<string, unknown>) {
  const leadId = payload.leadId as string | null | undefined;
  if (!leadId) return;

  // 检查该 lead 是否仍有"已支付/已完成"的订单
  const stillHasPaidOrder = await prisma.order.findFirst({
    where: {
      leadId,
      status: { in: [10, 20] },
      deletedAt: null,
    },
    select: { id: true },
  });

  // 没有任何已支付/已完成订单 → 把 achievementStatus 置 null（回到"未成交"）
  // 业务上等价于：销售看到该 lead 重新出现在"跟进中"列表
  if (!stillHasPaidOrder) {
    await prisma.lead.update({
      where: { id: leadId },
      data: { achievementStatus: null },
    });
  }
  // 如果还有已支付订单 → 不动 achievementStatus（保持成交状态）
}

// === handler 3：撤销取消 → Lead 状态恢复（复用 recalcLeadAchievement 也行，但语义更清晰）===
// 撤销时实际上不需要专门处理 achievementStatus —— 因为撤销恢复 order.status=0，
// recalcLeadAchievement 同样会判断"无已支付订单则置 null"。
// 但撤销前 cancelOrder 可能已经把 achievementStatus 置 null 了，撤销时仍保持 null 即可
// （销售可以手动点"标记成交"重置），不在 outbox 里恢复

// === 路由表 ===
export const HANDLERS: Record<string, OutboxHandler[]> = {
  "order.cancelled": [notifyOrderCancelled, recalcLeadAchievement],
  "order.cancel.undone": [recalcLeadAchievement], // 撤销也触发 lead 重算
};
