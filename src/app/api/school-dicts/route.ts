import { NextRequest } from "next/server";
import {
  querySchoolDicts, createSchoolDict, updateSchoolDict, deleteSchoolDict,
  getSchoolDictCities, getSchoolDictDistricts, importSchoolDicts,
} from "@/services/settings.service";
import { schoolDictQuerySchema, createSchoolDictSchema, updateSchoolDictSchema, importSchoolDictRowSchema } from "@/schemas/school";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/school-dicts — 查询学校字典 */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 特殊查询：获取城市列表（不缓存：用户导入新学校后立即可见）
    if (sp.get("cities") === "true") {
      const cities = await getSchoolDictCities();
      return success(cities);
    }

    // 特殊查询：获取指定城市的区划列表（不缓存）
    const districtCity = sp.get("districts");
    if (districtCity) {
      const districts = await getSchoolDictDistricts(districtCity);
      return success(districts);
    }

    // 常规分页查询
    const parsed = schoolDictQuerySchema.safeParse({
      keyword: sp.get("keyword") || undefined,
      city: sp.get("city") || undefined,
      district: sp.get("district") || undefined,
      level: sp.get("level") || undefined,
      page: sp.get("page") || "1",
      pageSize: sp.get("pageSize") || "50",
    });
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }
    const result = await querySchoolDicts(parsed.data);
    return success(result.data, { total: result.total, page: result.page, pageSize: result.pageSize });
  } catch {
    return error("INTERNAL_ERROR", "查询学校字典失败", 500);
  }
}

/** POST /api/school-dicts — 新增学校字典条目 或 批量导入 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();

    // 批量导入
    if (body._action === "import") {
      if (!Array.isArray(body.rows)) {
        return error("VALIDATION_ERROR", "导入数据格式错误，需要 rows 数组");
      }
      // 校验每行数据
      const validRows: Array<{ name: string; level: string; city: string; district: string; address?: string }> = [];
      for (let i = 0; i < body.rows.length; i++) {
        const parsed = importSchoolDictRowSchema.safeParse(body.rows[i]);
        if (!parsed.success) {
          return error("VALIDATION_ERROR", `第 ${i + 1} 行: ${parsed.error.issues[0].message}`);
        }
        validRows.push(parsed.data);
      }
      const result = await importSchoolDicts(validRows);
      return success(result);
    }

    // 单条创建
    const parsed = createSchoolDictSchema.safeParse(body);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }
    const result = await createSchoolDict(parsed.data);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/school-dicts — 更新学校字典条目 */
async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.id) return error("VALIDATION_ERROR", "缺少 ID");
    const { id, ...rest } = body;
    const parsed = updateSchoolDictSchema.safeParse(rest);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }
    const result = await updateSchoolDict(id, parsed.data);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/school-dicts?id=xxx — 删除学校字典条目 */
async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少 ID");
    await deleteSchoolDict(id);
    return success({ id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost, { permission: "settings:write" });
export const PUT = withAuth(handlePut, { permission: "settings:write" });
export const DELETE = withAuth(handleDelete, { permission: "settings:write" });
