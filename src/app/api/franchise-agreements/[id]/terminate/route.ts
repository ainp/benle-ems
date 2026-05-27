import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, serverError } from "@/lib/api-response";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { terminateFranchiseAgreement } from "@/services/franchise-agreement.service";
import { terminateFranchiseAgreementSchema } from "@/schemas/franchise-agreement";

/**
 * /api/franchise-agreements/[id]/terminate — 终止加盟协议（M2.4）
 *
 * 权限：franchise:write；status 1→0 + reason（≥10 字）+ terminatedAt
 */

interface RouteContext { params: Promise<{ id: string }> }

async function handlePost(request: NextRequest, ctx: AuthContext, routeCtx: RouteContext) {
  try {
    const { id } = await routeCtx.params;
    const body = await request.json();
    const parsed = terminateFranchiseAgreementSchema.safeParse({ id, reason: body?.reason });
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "终止参数不合法");
    }
    // M2.6 阶段 3：HQ 跨域终止加盟协议（操作另一 org 的生命周期 + DataExportJob），入口显式 bypass。
    const row = await runWithRlsBypass(() =>
      terminateFranchiseAgreement(parsed.data, { requestedBy: ctx.userId }),
    );
    return success(row);
  } catch (e) {
    return serverError(e, "终止加盟协议失败");
  }
}

export const POST = withAuth<RouteContext>(handlePost, { permission: "franchise:write" });
