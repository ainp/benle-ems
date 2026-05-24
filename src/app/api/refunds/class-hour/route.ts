import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { classHourRefundCalcSchema, classHourRefundExecuteSchema } from "@/schemas/finance";
import {
  previewClassHourRefund,
  createClassHourRefundRequest,
  queryClassHourRefunds,
} from "@/services/finance.service";
import { success, paginated, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

/**
 * 按课时退款（FIFO createdAt asc，教材不退）
 * GET  /api/refunds/class-hour                 → 列表（支持 approvalStatus/studentId 筛选）
 * POST /api/refunds/class-hour                 → 预览（不落库）
 * POST /api/refunds/class-hour?submit=1        → 创建待审批退款申请
 *
 * 审批：PATCH /api/refunds/[id]（approve/reject）
 * 权限：发起需要 classes:write（教务/销售），审批需要 finance:write
 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const result = await queryClassHourRefunds({
      campusId,
      studentId: sp.get("studentId") || undefined,
      approvalStatus: sp.get("approvalStatus") ? Number(sp.get("approvalStatus")) : undefined,
      page: Number(sp.get("page") || 1),
      pageSize: Number(sp.get("pageSize") || 20),
    }, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const submit = request.nextUrl.searchParams.get("submit") === "1";
    const body = await request.json();

    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    if (submit) {
      const parsed = classHourRefundExecuteSchema.safeParse(body);
      if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      const refund = await createClassHourRefundRequest(parsed.data, { userId: ctx.userId, orgScope });
      return success(refund);
    } else {
      const parsed = classHourRefundCalcSchema.safeParse(body);
      if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      const quote = await previewClassHourRefund(parsed.data, orgScope);
      return success(quote);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "退款操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
// 发起退款走 classes:write（教务/销售角色），审批在 [id] 路由走 finance:write
export const POST = withAuth(handlePost, { permission: "classes:write" });
