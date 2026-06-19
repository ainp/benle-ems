import type { AuthContext } from "./with-auth";
import { getDataScope } from "./data-scope";
import { canAccessCampus } from "./campus-scope";

/**
 * 订单行级访问校验（campus/sales/teacher 级；org 级由 service 层 withOrgScope 负责）。
 * 返回拒绝原因字符串，或 null（放行）。
 *
 * 单一来源：订单详情 API 与合同 PDF 等「按 id 直取」入口共用，确保可见性口径一致——
 * 合同 PDF 含学生/家长身份证、电话、地址、签名等敏感快照，可见性必须 = 订单详情，绝不可更宽。
 */
export function checkOrderAccess(
  order: { campusId: string; sellerId: string | null },
  ctx: AuthContext,
): string | null {
  const scope = getDataScope(ctx);
  if (scope === "all") return null;
  if (scope === "teacher") return "教师角色无权访问订单";
  if (scope === "campus" && !canAccessCampus(ctx, order.campusId)) {
    return "无权访问其他校区的订单";
  }
  if (scope === "sales" && order.sellerId !== ctx.userId) {
    return "无权访问其他顾问的订单";
  }
  return null;
}
