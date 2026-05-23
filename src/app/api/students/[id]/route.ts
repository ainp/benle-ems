import { NextRequest } from "next/server";
import { updateStudentSchema, updateStudentDetailSchema } from "@/schemas/student";
import { getStudentById, updateStudent, updateStudentDetail, deleteStudent } from "@/services/student.service";
import { prisma } from "@/lib/prisma";
import { success, error, notFound, forbidden } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { withOrgScope, assertCampusOrgAccess } from "@/lib/org-scope";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/students/[id] — 学生详情 */
async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const student = await getStudentById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!student) return notFound("学生不存在");
    return success(student);
  } catch (e) {
    const message = e instanceof Error ? e.message : "获取学生详情失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/students/[id] — 更新学生 */
async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();

    // 区分基础信息更新和详细信息更新
    if (body._type === "detail") {
      const parsed = updateStudentDetailSchema.safeParse(body);
      if (!parsed.success) {
        return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      }
      const result = await updateStudentDetail(id, parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
      return success(result);
    }

    // 更新课程顾问（salesUserId）
    // P0 越权防御：4 处 prisma 直 op 全部加 withOrgScope/assertCampusOrgAccess
    if (body._type === "salesUser") {
      const scope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
      const lead = await prisma.lead.findFirst({
        where: withOrgScope({ studentId: id, deletedAt: null }, scope),
        select: { id: true },
      });
      if (lead) {
        // updateMany + withOrgScope defense-in-depth（即便 lead.id 是上一步查到的同 org，再过一次防漂移）
        const upd = await prisma.lead.updateMany({
          where: withOrgScope({ id: lead.id, deletedAt: null }, scope),
          data: { salesUserId: body.salesUserId || null },
        });
        if (upd.count === 0) return notFound("线索不存在");
      } else if (body.salesUserId) {
        // 补建 Lead（历史遗留学生可能没有 Lead）— student 也走 org 校验
        const student = await prisma.student.findFirst({
          where: withOrgScope({ id, deletedAt: null }, scope),
          select: { campusId: true },
        });
        if (!student) return notFound("学生不存在");
        if (!student.campusId) return error("VALIDATION_ERROR", "学生未关联校区，无法补建线索");
        // 显式再校验 campusId 在 ctx 可见 org（defense-in-depth）
        try {
          await assertCampusOrgAccess(scope, student.campusId);
        } catch (e) {
          return forbidden(e instanceof Error ? e.message : "无权操作该校区");
        }
        await prisma.lead.create({
          data: { studentId: id, campusId: student.campusId, salesUserId: body.salesUserId },
        });
      }
      return success({ updated: true });
    }

    const parsed = updateStudentSchema.safeParse(body);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }
    const student = await updateStudent(id, parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(student);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/students/[id] — 删除学生（软删除） */
async function handleDelete(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteStudent(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "students:read" });
export const PUT = withAuth(handlePut, { permission: "students:write" });
export const DELETE = withAuth(handleDelete, { permission: "students:write" });
