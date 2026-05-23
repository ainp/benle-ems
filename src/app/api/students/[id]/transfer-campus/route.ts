import { NextRequest } from "next/server";
import { z } from "zod";
import { previewTransferCampus, transferStudentCampus } from "@/services/student.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext, validateCampusAccess } from "@/lib/with-auth";
import { ROLES } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

type RouteParams = { params: Promise<{ id: string }> };

const transferSchema = z.object({
  toCampusId: z.string({ required_error: "请选择目标校区" }).min(1, "请选择目标校区"),
  newSalesUserId: z.string({ required_error: "请选择新校区的课程顾问" }).min(1, "请选择新校区的课程顾问"),
  newName: z.string().trim().max(100).optional(),
  reason: z.string().trim().max(500).optional(),
  acknowledgePending: z.boolean().optional(),
});

/** 校验操作权限：仅 super_admin / campus_admin（campus_admin 必须同时是原校区+目标校区的管理员） */
async function checkPermission(
  ctx: AuthContext,
  studentId: string,
  toCampusId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  // 仅 super_admin / campus_admin 可操作
  const allowed = ctx.roles.some((r) => r === ROLES.SUPER_ADMIN || r === ROLES.CAMPUS_ADMIN);
  if (!allowed) return { ok: false, message: "仅超级管理员/校区管理员可执行转校区" };
  if (ctx.isSuperAdmin) return { ok: true };

  // campus_admin 必须同时拥有原校区+目标校区的访问权限
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { campusId: true },
  });
  if (!student?.campusId) return { ok: false, message: "学生未关联校区" };
  if (!validateCampusAccess(ctx, student.campusId)) {
    return { ok: false, message: "无原校区管理权限" };
  }
  if (!validateCampusAccess(ctx, toCampusId)) {
    return { ok: false, message: "无目标校区管理权限（跨校区转移需联系超级管理员）" };
  }
  return { ok: true };
}

/** GET /api/students/[id]/transfer-campus?toCampusId=xxx — 转校区预检 */
async function handleGet(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const toCampusId = searchParams.get("toCampusId");
    if (!toCampusId) return error("VALIDATION_ERROR", "缺少目标校区参数");

    const perm = await checkPermission(ctx, id, toCampusId);
    if (!perm.ok) return error("FORBIDDEN", perm.message, 403);

    const preview = await previewTransferCampus(id, toCampusId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(preview);
  } catch (e) {
    const message = e instanceof Error ? e.message : "预检失败";
    return error("INTERNAL_ERROR", message, 400);
  }
}

/** POST /api/students/[id]/transfer-campus — 执行转校区 */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = transferSchema.safeParse(body);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    const perm = await checkPermission(ctx, id, parsed.data.toCampusId);
    if (!perm.ok) return error("FORBIDDEN", perm.message, 403);

    const result = await transferStudentCampus(
      { studentId: id, ...parsed.data },
      ctx.userId,
      { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    );
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "转校区失败";
    return error("INTERNAL_ERROR", message, 400);
  }
}

export const GET = withAuth<RouteParams>(handleGet, { permission: "students:write" });
export const POST = withAuth<RouteParams>(handlePost, { permission: "students:write" });
