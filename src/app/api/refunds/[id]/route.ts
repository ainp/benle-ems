import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { confirmRefund, approveClassHourRefund, rejectClassHourRefund, approveOrderRefund, approveApprovalRejectedRefund, approveReconcileMismatchRefund } from "@/services/finance.service";
import { approvePeriodRefund } from "@/services/finance-refund.service";
import { completeDowngradeTransfer } from "@/services/period-transfer.service";
import { success, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/refunds/[id] — 确认退款成功（旧：金额直退流程） */
async function handlePost(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // 行级权限检查：校区级角色只能操作本校区的退款
    const scope = getDataScope(ctx);
    if (scope === "campus") {
      const refund = await prisma.refund.findUnique({
        where: { id },
        include: { payment: { include: { order: { select: { campusId: true } }, deposit: { select: { campusId: true } } } } },
      });
      if (!refund) return error("NOT_FOUND", "退款记录不存在", 404);
      const refundCampusId = refund.payment?.order?.campusId || refund.payment?.deposit?.campusId || refund.campusId;
      if (refundCampusId && !canAccessCampus(ctx, refundCampusId)) {
        return error("FORBIDDEN", "无权操作其他校区的退款", 403);
      }
    }

    const result = await confirmRefund(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "退款确认失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/**
 * PATCH /api/refunds/[id]?action=approve|reject
 * 课时退款审批流：approve 执行 FIFO 扣减 + Ledger；reject 仅标记
 */
async function handlePatch(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const action = request.nextUrl.searchParams.get("action");
    const body = await request.json().catch(() => ({}));
    const comment = typeof body?.comment === "string" ? body.comment : undefined;

    // 行级权限：校区级角色只能审批本校区
    const scope = getDataScope(ctx);
    if (scope === "campus") {
      const refund = await prisma.refund.findUnique({
        where: { id },
        select: { campusId: true },
      });
      if (!refund) return error("NOT_FOUND", "退款记录不存在", 404);
      if (refund.campusId && !canAccessCampus(ctx, refund.campusId)) {
        return error("FORBIDDEN", "无权审批其他校区的退款", 403);
      }
    }

    if (action === "approve") {
      // 按 refundType 分发：1=按课时退、2=按期退、3=整单退、4=转期差价退款、5=审批拒退、6=对账金额不符退款
      const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
      const refund = await prisma.refund.findUnique({
        where: { id },
        select: { refundType: true },
      });
      if (!refund) return error("NOT_FOUND", "退款记录不存在", 404);
      if (refund.refundType === 2) {
        const result = await approvePeriodRefund(id, ctx.userId, comment, orgScope);
        return success(result);
      }
      if (refund.refundType === 4) {
        // 转期差价：settle period + 同步 ClassHour + 作废/重签合同 + 标记 Refund 通过
        await completeDowngradeTransfer(id, ctx.userId);
        await prisma.refund.update({
          where: { id },
          data: {
            approvalStatus: 1, approverId: ctx.userId,
            approvedAt: new Date(), approveComment: comment, status: 10,
          },
        });
        return success({ refundId: id, refundType: 4, status: "approved" });
      }
      if (refund.refundType === 5) {
        // 审批拒退：Payment 10→20 + Order 5→30 + ClassHour 回收 + 释放优惠券/线索/定金
        const result = await approveApprovalRejectedRefund(id, ctx.userId, comment, orgScope);
        return success(result);
      }
      if (refund.refundType === 6) {
        // 对账金额不符退款：Payment 10→20 + Order 5→30 + ClassHour 回收 + 释放优惠券/线索/定金
        const result = await approveReconcileMismatchRefund(id, ctx.userId, comment, orgScope);
        return success(result);
      }
      const result = refund.refundType === 3
        ? await approveOrderRefund(id, ctx.userId, comment, orgScope)
        : await approveClassHourRefund(id, ctx.userId, comment, orgScope);
      return success(result);
    }
    if (action === "reject") {
      // reject 不动 ClassHour，所有 refundType 通用此入口
      const result = await rejectClassHourRefund(id, ctx.userId, comment, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
      // 拒绝 refundType=4 时同步把关联转期标记 cancelled
      await prisma.periodTransfer.updateMany({
        where: { refundId: id, status: "pending" },
        data: { status: "cancelled" },
      });
      return success(result);
    }
    return error("VALIDATION_ERROR", "缺少 action 参数（approve/reject）");
  } catch (e) {
    const message = e instanceof Error ? e.message : "操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "finance:write" });
export const PATCH = withAuth(handlePatch, { permission: "finance:write" });
