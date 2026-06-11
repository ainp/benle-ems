/**
 * 多商户收款辅助（P1 支付多商户化）
 */

/**
 * 多商户回调地址：带 accountId，供回调路由 /api/payments/{channel}/notify/[accountId]
 * 按路径定位该商户密钥验签（plan_payment_multi_merchant.md §2 解决「密钥定位鸡生蛋」）。
 * base 取 AUTH_URL（与全局 notify_url 同源）。
 */
export function buildPaymentNotifyUrl(channel: "wechat" | "alipay", accountId: string): string {
  const base = (process.env.AUTH_URL || "").replace(/\/$/, "");
  return `${base}/api/payments/${channel}/notify/${accountId}`;
}
