import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createOrderSchema, orderQuerySchema } from "@/schemas/order";
import { createOrder, queryOrders } from "@/services/order.service";
import { success, paginated, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";

/** GET /api/orders — 查询订单列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // sales 角色强制过滤为自己的订单
    const scope = getDataScope(ctx);
    const sellerId = scope === "sales" ? ctx.userId : undefined;

    const parsed = orderQuerySchema.safeParse({
      campusId: sp.get("campusId") || undefined,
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

    const result = await queryOrders(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询订单失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/orders — 创建订单 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createOrderSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const order = await createOrder(parsed.data);
    return success(order);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建订单失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
export const POST = withAuth(handlePost, { permission: "orders:write" });
