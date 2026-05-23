import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createOrderSchema, orderQuerySchema } from "@/schemas/order";
import { createOrder, queryOrders } from "@/services/order.service";
import { success, paginated, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

/** GET /api/orders — 查询订单列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 数据权限过滤：
    // - super_admin: 无过滤
    // - campus_admin/receptionist/finance: 强制 campusId 过滤
    // - sales: 强制 sellerId = 当前用户
    // - teacher: 无权访问订单
    const scope = getDataScope(ctx);
    if (scope === "teacher") {
      return error("FORBIDDEN", "教师角色无权访问订单", 403);
    }

    const sellerId = scope === "sales" ? ctx.userId : undefined;
    // 多校区适配：前端传 campusId 且在 ctx.campusIds 里 → 用前端选的；越权 → 403
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }

    const parsed = orderQuerySchema.safeParse({
      campusId,
      studentId: sp.get("studentId") || undefined,
      status: sp.get("status") || undefined,
      keyword: sp.get("keyword") || undefined,
      startDate: sp.get("startDate") || undefined,
      endDate: sp.get("endDate") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
      sellerId,
    });

    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await queryOrders(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询订单失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/orders — 创建订单 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    // sales 角色自动设置 sellerId 为当前用户
    const scope = getDataScope(ctx);
    if (scope === "sales" && !body.sellerId) {
      body.sellerId = ctx.userId;
    }
    const parsed = createOrderSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const order = await createOrder(parsed.data, {
      userId: ctx.userId,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success(order);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建订单失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
export const POST = withAuth(handlePost, { permission: "orders:write" });
