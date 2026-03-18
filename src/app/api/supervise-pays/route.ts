import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { supervisePayQuerySchema } from "@/schemas/finance";
import { querySupervisePays } from "@/services/finance.service";
import { paginated, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 校区级角色强制 campusId 过滤
    const scope = getDataScope(ctx);
    const campusId = scope === "campus"
      ? ctx.campusIds[0]
      : (sp.get("campusId") || undefined);

    const parsed = supervisePayQuerySchema.safeParse({
      campusId,
      checkStatus: sp.get("checkStatus") || undefined,
      startDate: sp.get("startDate") || undefined,
      endDate: sp.get("endDate") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await querySupervisePays(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询监管支付失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
