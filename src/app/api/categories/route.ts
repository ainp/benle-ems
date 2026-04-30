import { NextRequest } from "next/server";
import { createCategorySchema } from "@/schemas/course";
import { getCategoryTree, createCategory, updateCategory, deleteCategory } from "@/services/course.service";
import { success, successDict, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/categories — 获取分类树（默认不缓存，?simple=true 走字典缓存） */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const tree = await getCategoryTree();
    const simple = request.nextUrl.searchParams.get("simple") === "true";
    return simple ? successDict(tree) : success(tree);
  } catch {
    return error("INTERNAL_ERROR", "获取分类失败", 500);
  }
}

/** POST /api/categories — 创建分类 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createCategorySchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const category = await createCategory(parsed.data);
    return success(category);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建分类失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/categories — 更新分类 */
async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.id) return error("VALIDATION_ERROR", "缺少分类 ID");
    const { id, ...data } = body;
    if (!data.name?.trim()) return error("VALIDATION_ERROR", "请输入分类名称");
    const category = await updateCategory(id, data);
    return success(category);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新分类失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/categories?id=xxx — 删除分类 */
async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少分类 ID");
    await deleteCategory(id);
    return success({ id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除分类失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "products:read" });
export const POST = withAuth(handlePost, { permission: "products:write" });
export const PUT = withAuth(handlePut, { permission: "products:write" });
export const DELETE = withAuth(handleDelete, { permission: "products:write" });
