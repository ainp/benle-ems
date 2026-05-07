import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { queryInFlightSummary } from "@/services/finance.service";
import { getDataScope } from "@/lib/data-scope";
import { success, error } from "@/lib/api-response";

/** GET /api/finance/in-flight — 在途资金看板（Order.status=5 汇总） */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const { searchParams } = new URL(request.url);
    const requestedCampusId = searchParams.get("campusId") ?? undefined;

    // 数据范围：scope=campus 时强制使用用户所属校区，忽略前端 campusId
    const scope = getDataScope(ctx);
    let campusId: string | undefined;
    if (scope === "all") {
      campusId = requestedCampusId;
    } else if (scope === "campus") {
      campusId = ctx.campusIds[0];
    } else {
      // sales/teacher 不应访问财务看板，返回空
      return success({ total: { count: 0, amount: 0 }, byMethod: {} });
    }

    const data = await queryInFlightSummary(campusId);
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询在途资金失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
