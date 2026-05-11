/**
 * Outbox 事件 handler 注册表
 *
 * 每个 handler 必须满足：
 * 1. 幂等（同一 event 重复执行不产生副作用）
 * 2. 抛错向上传播（worker 会 catch 并重试）
 * 3. 独立 → 不依赖其他 handler 的执行顺序
 */

import { prisma } from "@/lib/prisma";
import { CANCEL_REASONS, type CancelReasonCode } from "@/lib/order-cancel-reasons";

// === handler 类型 ===
export type OutboxHandler = (payload: Record<string, unknown>, eventId: string) => Promise<void>;

// === 工具：字符串截断（微信 thing 字段最多 20 字） ===
function truncate(s: string | null | undefined, max = 20): string {
  if (!s) return "-";
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

// === 工具：拼装订单取消模板数据 ===
// 微信订阅通知字段名取决于模板配置（thing1/thing2/amount1 等）
// 用 env var 让运维在模板审核通过后无需改代码即可调整字段名
function buildOrderCancelTemplateData(payload: Record<string, unknown>) {
  const fStudent = process.env.WECHAT_ORDER_CANCEL_FIELD_STUDENT ?? "thing1";
  const fCourse  = process.env.WECHAT_ORDER_CANCEL_FIELD_COURSE  ?? "thing2";
  const fAmount  = process.env.WECHAT_ORDER_CANCEL_FIELD_AMOUNT  ?? "amount1";
  const fReason  = process.env.WECHAT_ORDER_CANCEL_FIELD_REASON  ?? "const1";
  const fOrderNo = process.env.WECHAT_ORDER_CANCEL_FIELD_ORDER_NO ?? "character_string1";

  const reasonCode = payload.reasonCode as CancelReasonCode | undefined;
  const reasonLabel = reasonCode && CANCEL_REASONS[reasonCode]
    ? CANCEL_REASONS[reasonCode].label
    : "其他";

  const payPriceFen = Number(payload.payPrice ?? 0);
  return {
    [fStudent]: { value: truncate(payload.studentName as string, 20) },
    [fCourse]:  { value: truncate(payload.firstCourseName as string, 20) },
    [fAmount]:  { value: (payPriceFen / 100).toFixed(2) },
    [fReason]:  { value: reasonLabel },
    [fOrderNo]: { value: truncate(payload.orderNo as string, 32) },
  };
}

// === handler 1：取消订单 → 微信订阅通知家长 ===
async function notifyOrderCancelled(payload: Record<string, unknown>, eventId: string) {
  const templateId = process.env.WECHAT_ORDER_CANCEL_TEMPLATE_ID;
  if (!templateId) {
    // 模板未配置 → 优雅跳过（管理员未发布该模板时不影响其他 handler）
    return;
  }
  const studentId = payload.studentId as string | undefined;
  const orderId = payload.orderId as string | undefined;
  const orderNo = payload.orderNo as string | undefined;
  if (!studentId || !orderId || !orderNo) return;

  // 查找学生绑定的小程序家长账号
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { memberUser: { select: { id: true, wechatMpOpenId: true } } },
  });
  const mu = student?.memberUser;
  if (!mu?.wechatMpOpenId) {
    // 家长未绑定服务号 → 不发送（不算失败）
    return;
  }

  // 幂等检查：同一订单 + 同一类型 已发送过 → 跳过
  const existing = await prisma.wechatNotification.findFirst({
    where: { memberUserId: mu.id, relatedId: orderId, type: "order_cancelled" },
    select: { id: true, status: true },
  });
  if (existing && existing.status === 1) return; // 已成功发过

  // 构造模板数据 + 调微信 SDK
  // 公众号后台「模板消息」入口（/advanced/tmplmsg）用的是 cgi-bin/message/template/send API
  // ≠ 「订阅通知」入口（subscribe/bizsend），两者数据格式相同但 API endpoint 不同
  const data = buildOrderCancelTemplateData(payload);
  let result;
  try {
    const { sendTemplateMessage } = await import("@/lib/wechat");
    result = await sendTemplateMessage(mu.wechatMpOpenId, templateId, data);
  } catch (e) {
    throw new Error(`微信模板消息发送异常: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 写审计记录（成功/失败都写，便于后台排查）
  const success = result.errcode === 0;
  await prisma.wechatNotification.create({
    data: {
      memberUserId: mu.id,
      type: "order_cancelled",
      templateId,
      openId: mu.wechatMpOpenId,
      content: { eventId, request: data, response: { errcode: result.errcode, errmsg: result.errmsg, msgid: result.msgid } },
      relatedId: orderId,
      status: success ? 1 : 2, // 1=已发送 2=失败
      wechatMsgId: success ? String(result.msgid) : null,
      errorMsg: success ? null : `${result.errcode} ${result.errmsg}`.slice(0, 500),
    },
  });

  // 微信侧失败 → 抛错让 outbox 重试（只有非可重试错误才直接 swallow）
  // 41030（page 不正确）/ 43101（用户拒收）等是配置/用户问题，不重试
  const NON_RETRYABLE = new Set([41030, 43101, 47003]);
  if (!success && !NON_RETRYABLE.has(result.errcode)) {
    throw new Error(`微信通知失败 errcode=${result.errcode} ${result.errmsg}`);
  }
}

// === handler 2：取消订单 → Lead achievementStatus 重算 ===
async function recalcLeadAchievement(payload: Record<string, unknown>) {
  const leadId = payload.leadId as string | null | undefined;
  if (!leadId) return;

  // 检查该 lead 是否仍有"客户已付款"的订单（v3：status=5 已扣款待对账 + 10 已对账 + 20 已完成）
  const stillHasPaidOrder = await prisma.order.findFirst({
    where: {
      leadId,
      status: { in: [5, 10, 20] },
      deletedAt: null,
    },
    select: { id: true },
  });

  // 没有任何已付款订单 → 把 achievementStatus 置 null（回到"未成交"）
  // 业务上等价于：销售看到该 lead 重新出现在"跟进中"列表
  if (!stillHasPaidOrder) {
    await prisma.lead.update({
      where: { id: leadId },
      data: { achievementStatus: null },
    });
  }
}

// === handler 3：取消后晚到的支付回调（异常事件，需要财务介入退款） ===
async function alertPaymentCallbackAfterCancel(payload: Record<string, unknown>) {
  // Sentry 接入前的兜底：写显眼日志（docker logs 可查）
  // 该事件极罕见（取消后用户仍扫码成功），但一旦发生必须人工处理：
  //   - 微信/支付宝侧已扣款，但订单已 status=30
  //   - 需财务发起退款（payMethod 对应的渠道方平台）
  console.warn("[ALERT][outbox] payment.callback_after_cancel — 财务需介入退款:", {
    orderId: payload.orderId,
    paymentId: payload.paymentId,
    payMethod: payload.payMethod,
    channelOrderNo: payload.channelOrderNo,
    amount: payload.amount,
    occurredAt: payload.occurredAt,
  });
  // TODO(Sentry 接入后): Sentry.captureMessage(..., "warning")
}

// === handler 4：微信/支付宝对账异常（财务标记后通知运营介入） ===
async function alertReconcileAnomaly(payload: Record<string, unknown>) {
  console.warn("[ALERT][outbox] payment.reconcile_anomaly — 渠道对账异常需运营跟进:", {
    orderId: payload.orderId,
    paymentId: payload.paymentId,
    payMethod: payload.payMethod,
    channelOrderNo: payload.channelOrderNo,
    amount: payload.amount,
    reviewerUserId: payload.reviewerUserId,
    reviewComment: payload.reviewComment,
  });
  // TODO(Sentry 接入后): Sentry.captureMessage(..., "warning")
}

// === handler 5：审批被拒但客户已扣款（需财务介入退款） ===
async function alertApprovalRejectedAfterPaid(payload: Record<string, unknown>) {
  console.warn("[ALERT][outbox] approval.rejected_after_paid — 已扣款审批被拒需财务退款:", {
    orderId: payload.orderId,
    paymentId: payload.paymentId,
    payMethod: payload.payMethod,
    amount: payload.amount,
    approverUserId: payload.approverUserId,
    comment: payload.comment,
    occurredAt: payload.occurredAt,
  });
  // TODO(Sentry 接入后): Sentry.captureMessage(..., "warning")
}

// === 路由表 ===
export const HANDLERS: Record<string, OutboxHandler[]> = {
  "order.cancelled": [notifyOrderCancelled, recalcLeadAchievement],
  "order.cancel.undone": [recalcLeadAchievement],
  "payment.callback_after_cancel": [alertPaymentCallbackAfterCancel],
  "payment.reconcile_anomaly": [alertReconcileAnomaly],
  "approval.rejected_after_paid": [alertApprovalRejectedAfterPaid],
};
