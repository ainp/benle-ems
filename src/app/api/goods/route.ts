import { NextRequest } from "next/server";
import { createGoodsSchema } from "@/schemas/goods";
import { queryGoods, getGoodsSimple, createGoods, updateGoods, deleteGoods } from "@/services/goods.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/goods — 商品列表 */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const simple = request.nextUrl.searchParams.get("simple");
    const categoryType = request.nextUrl.searchParams.get("categoryType") ?? undefined;
    if (simple === "true") {
      const goods = await getGoodsSimple(categoryType);
      return success(goods);
    }
    const goods = await queryGoods(categoryType);
    return success(goods);
  } catch {
    return error("INTERNAL_ERROR", "获取商品列表失败", 500);
  }
}

/** POST /api/goods — 创建商品 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createGoodsSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const goods = await createGoods(parsed.data);
    return success(goods);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/goods — 更新商品 */
async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.id) return error("VALIDATION_ERROR", "缺少商品 ID");
    const { id, ...data } = body;
    const goods = await updateGoods(id, data);
    return success(goods);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/goods?id=xxx — 删除商品 */
async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少商品 ID");
    await deleteGoods(id);
    return success({ id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "products:read" });
export const POST = withAuth(handlePost, { permission: "products:write" });
export const PUT = withAuth(handlePut, { permission: "products:write" });
export const DELETE = withAuth(handleDelete, { permission: "products:write" });
