import { NextRequest } from "next/server";
import {
  queryCampusSchools, enableSchoolForCampus, disableSchoolForCampus, addToDictAndEnable,
} from "@/services/settings.service";
import { createCampusSchoolSchema, addToDictAndEnableSchema } from "@/schemas/school";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/campus-schools — 查询校区已启用学校 */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const campusId = sp.get("campusId");
    if (!campusId) return error("VALIDATION_ERROR", "请选择校区");

    const data = await queryCampusSchools(campusId);

    const simple = sp.get("simple");
    if (simple === "true") {
      // 简要模式：返回 id + 学校名称（含类型·区划）
      const simplified = data.map((cs) => ({
        id: cs.id,
        name: cs.schoolDict.name,
        level: cs.schoolDict.level,
        district: cs.schoolDict.district,
      }));
      return success(simplified);
    }
    return success(data);
  } catch {
    return error("INTERNAL_ERROR", "获取校区学校列表失败", 500);
  }
}

/** POST /api/campus-schools — 启用学校或添加到字典并启用 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();

    // 一步完成：添加到字典并启用
    if (body._action === "addToDict") {
      const parsed = addToDictAndEnableSchema.safeParse(body);
      if (!parsed.success) {
        return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      }
      const { campusId, ...dictData } = parsed.data;
      const result = await addToDictAndEnable(campusId, dictData);
      return success(result);
    }

    // 普通启用
    const parsed = createCampusSchoolSchema.safeParse(body);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }
    const result = await enableSchoolForCampus(parsed.data.campusId, parsed.data.schoolDictId);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "操作失败";
    // 唯一约束冲突
    if (message.includes("Unique constraint")) {
      return error("VALIDATION_ERROR", "该学校已在此校区启用");
    }
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/campus-schools?id=xxx — 移除校区学校 */
async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少 ID");
    await disableSchoolForCampus(id);
    return success({ id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

// 仅需登录
export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost);
export const DELETE = withAuth(handleDelete);
