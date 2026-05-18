/**
 * 续费业务订单中，根据 items 上 SKU 绑定的 renewalDiscountPolicyId 拼出
 * 应自动应用的续费政策 ID 列表（去重）。前后端共用，对入参只要求 renewalDiscountPolicyId 字段。
 */
export function collectAutoRenewalPolicyIds(
  items: ReadonlyArray<{ renewalDiscountPolicyId?: string | null }>,
): string[] {
  return Array.from(new Set(
    items
      .map((i) => i.renewalDiscountPolicyId)
      .filter((id): id is string => id != null && id.length > 0),
  ));
}
