import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { queryCampuses, createCampus, updateCampus, deleteCampus } from "@/services/settings.service";
import { success, successDict, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/campuses — 校区列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const simple = sp.get("simple");
    // 简要模式（校区切换器用）— 按用户权限过滤
    if (simple === "true") {
      const where: Record<string, unknown> = { deletedAt: null, status: 1 };
      // 非超管只返回用户可管理的校区
      if (!ctx.isSuperAdmin && ctx.campusIds.length > 0) {
        where.id = { in: ctx.campusIds };
      }
      const campuses = await prisma.campus.findMany({
        where,
        select: { id: true, name: true, shortName: true, priceTier: true, city: true },
        orderBy: { sort: "asc" },
      });
      // ⚠️ 不能 successDict（max-age=300）— 响应按 ctx.campusIds 过滤，
      // 不同用户登录同一浏览器会拿到错误缓存（看到别人的校区）
      return success(campuses);
    }
    // 完整列表（设置页用）— 不缓存，确保增删改后实时刷新
    const campuses = await queryCampuses();
    return success(campuses);
  } catch {
    return error("INTERNAL_ERROR", "获取校区列表失败", 500);
  }
}

/** POST /api/campuses — 创建校区 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.name) return error("VALIDATION_ERROR", "请输入校区名称");
    const campus = await createCampus(body);
    return success(campus);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/campuses — 更新校区 */
async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.id) return error("VALIDATION_ERROR", "缺少校区 ID");
    const { id, ...data } = body;
    const campus = await updateCampus(id, data);
    return success(campus);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/campuses?id=xxx — 删除校区 */
async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少校区 ID");
    await deleteCampus(id);
    return success({ id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

// simple=true 模式仅需登录（所有角色都需要切换校区），完整列表需 settings:read
export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost, { permission: "settings:write" });
export const PUT = withAuth(handlePut, { permission: "settings:write" });
export const DELETE = withAuth(handleDelete, { permission: "settings:write" });
