import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";
import { success, successDict, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

const DICT_TYPE = "class_level";

/** GET /api/class-levels — 列表；?simple=true 走字典缓存 */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const simple = sp.get("simple") === "true";
    const items = await prisma.dictionary.findMany({
      where: { dictType: DICT_TYPE },
      orderBy: { sort: "asc" },
      select: { id: true, label: true, value: true, sort: true, status: true, remark: true },
    });
    return simple ? successDict(items) : success(items);
  } catch {
    return error("INTERNAL_ERROR", "获取课程级别失败", 500);
  }
}

/** POST — 新增 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const name = String(body.name ?? "").trim();
    if (!name) return error("VALIDATION_ERROR", "请输入级别名称");
    const sort = Number.isFinite(Number(body.sort)) ? Number(body.sort) : 0;
    const status = body.status === 0 ? 0 : 1;
    const remark = body.remark ? String(body.remark).trim() : null;

    // 同名校验
    const dup = await prisma.dictionary.findFirst({ where: { dictType: DICT_TYPE, value: name } });
    if (dup) return error("VALIDATION_ERROR", `级别「${name}」已存在`);

    const created = await prisma.dictionary.create({
      data: { dictType: DICT_TYPE, label: name, value: name, sort, status, remark },
    });
    return success(created);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT — 更新（改名时级联更新 Class.level） */
async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const id = String(body.id ?? "");
    if (!id) return error("VALIDATION_ERROR", "缺少 ID");
    const newName = body.name === undefined ? undefined : String(body.name).trim();
    if (newName !== undefined && !newName) return error("VALIDATION_ERROR", "级别名称不能为空");

    const current = await prisma.dictionary.findUnique({ where: { id } });
    if (!current || current.dictType !== DICT_TYPE) return error("NOT_FOUND", "级别不存在", 404);

    // 改名同名校验
    if (newName && newName !== current.value) {
      const dup = await prisma.dictionary.findFirst({
        where: { dictType: DICT_TYPE, value: newName, NOT: { id } },
      });
      if (dup) return error("VALIDATION_ERROR", `级别「${newName}」已存在`);
    }

    const updateData: Record<string, unknown> = {};
    if (newName !== undefined) { updateData.label = newName; updateData.value = newName; }
    if (body.sort !== undefined) updateData.sort = Number(body.sort) || 0;
    if (body.status !== undefined) updateData.status = body.status === 0 ? 0 : 1;
    if (body.remark !== undefined) updateData.remark = body.remark ? String(body.remark).trim() : null;

    // M2.6 阶段 3：级别改名级联更新【所有 org】的班级（Class.level 存字符串字典值），属全局字典管理 →
    // 入口显式 runWithRlsBypass（否则 scoped 会漏改其他 org 班级 → 不一致），内层交互事务走 runScopedTx。
    const result = await runWithRlsBypass(() =>
      runScopedTx(async (tx) => {
        const updated = await tx.dictionary.update({ where: { id }, data: updateData });
        // 改名时级联更新已有班级（Class.level 存的是 value 字符串）
        if (newName && newName !== current.value) {
          await tx.class.updateMany({ where: { level: current.value }, data: { level: newName } });
        }
        return updated;
      }),
    );
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE — 有班级引用时拒绝删除 */
async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少 ID");

    const current = await prisma.dictionary.findUnique({ where: { id } });
    if (!current || current.dictType !== DICT_TYPE) return error("NOT_FOUND", "级别不存在", 404);

    const usedCount = await prisma.class.count({ where: { level: current.value, deletedAt: null } });
    if (usedCount > 0) {
      return error("VALIDATION_ERROR", `该级别被 ${usedCount} 个班级使用，无法删除。可以改为停用。`);
    }

    await prisma.dictionary.delete({ where: { id } });
    return success({ id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

// GET：班级页所有角色都要用，仅登录；其他：products:write（与课程管理一致）
export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost, { permission: "products:write" });
export const PUT = withAuth(handlePut, { permission: "products:write" });
export const DELETE = withAuth(handleDelete, { permission: "products:write" });
