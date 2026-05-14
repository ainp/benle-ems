/**
 * 支付/对账状态机校验 helper
 *
 * 三出口入口（reapproveReconcileAnomaly / createReconcileMismatchRefund / closeReconcileLost）
 * 共用同一组前置校验：
 *   - offline:        reviewStatus=3 + status=5（已支付待对账）
 *   - wechat/alipay:  reviewStatus=3 + status=10（已收款）
 *
 * approveReconcileMismatchRefund（已 3→2）不复用此 helper：它执行时 reviewStatus 已被
 * createReconcileMismatchRefund 改成 2，单独 inline 校验 status。
 */

export interface ReconcileAnomalyPaymentLike {
  reviewStatus: number;
  status: number;
  payMethod: string | null;
}

export function assertReconcileAnomalyState(
  payment: ReconcileAnomalyPaymentLike,
  errorContext: string,
): { isOffline: boolean; expected: 5 | 10 } {
  if (payment.reviewStatus !== 3) {
    throw new Error(`仅对账异常状态可走「${errorContext}」`);
  }
  const isOffline = payment.payMethod === "offline";
  const expected: 5 | 10 = isOffline ? 5 : 10;
  if (payment.status !== expected) {
    const label = isOffline ? "已支付待对账" : "已收款";
    throw new Error(
      `${isOffline ? "offline " : ""}支付单未在「${label}」状态，无法走${errorContext}`,
    );
  }
  return { isOffline, expected };
}
