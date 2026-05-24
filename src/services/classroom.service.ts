import { prisma } from "@/lib/prisma";
import { assertCampusOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
import type { CreateClassroomInput, UpdateClassroomInput } from "@/schemas/class";

/**
 * Classroom 无 organizationId 直列，通过 campus.organizationId nested filter 隔离。
 * 与 Deposit 同款模式。
 */
function classroomOrgScopeWhere(orgScope: OrgScopeInput): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { campus: { organizationId: { in: orgIds } } };
}

/** 查询教室列表 */
export async function queryClassrooms(orgScope: OrgScopeInput, campusId?: string) {
  const where: Record<string, unknown> = { deletedAt: null, ...classroomOrgScopeWhere(orgScope) };
  if (campusId) where.campusId = campusId;

  return prisma.classroom.findMany({
    where,
    orderBy: { sort: "asc" },
    include: {
      campus: { select: { id: true, name: true } },
      _count: { select: { schedules: { where: { status: { not: 2 }, deletedAt: null } } } },
    },
  });
}

/** 创建教室（入口加 campus org 守卫） */
export async function createClassroom(input: CreateClassroomInput, orgScope: OrgScopeInput) {
  await assertCampusOrgAccess(orgScope, input.campusId);
  return prisma.classroom.create({ data: input });
}

/** 更新教室（入口加 org 守卫） */
export async function updateClassroom(
  id: string,
  input: UpdateClassroomInput,
  orgScope: OrgScopeInput,
) {
  // 入口守卫：教室必须在可见 org（nested campus）
  const guard = await prisma.classroom.findFirst({
    where: { id, ...classroomOrgScopeWhere(orgScope) },
    select: { id: true },
  });
  if (!guard) throw new Error("教室不存在");

  // 如果修改了 maxStudent，校验关联班级的学生数不超过新值
  if (input.maxStudent !== undefined && input.maxStudent > 0) {
    const classesUsingRoom = await prisma.class.findMany({
      where: { classroomId: id, deletedAt: null },
      select: { id: true, name: true, maxStudent: true },
    });
    for (const cls of classesUsingRoom) {
      const studentCount = await prisma.classStudent.count({
        where: { classId: cls.id, status: 1 },
      });
      if (studentCount > input.maxStudent) {
        throw new Error(`班级「${cls.name}」已有 ${studentCount} 名学生，不能将教室最大人数设为 ${input.maxStudent}`);
      }
    }
  }
  return prisma.classroom.update({ where: { id }, data: input });
}

/** 删除教室（软删除）— 入口加 org 守卫 */
export async function deleteClassroom(id: string, orgScope: OrgScopeInput) {
  // 入口守卫
  const guard = await prisma.classroom.findFirst({
    where: { id, ...classroomOrgScopeWhere(orgScope) },
    select: { id: true },
  });
  if (!guard) throw new Error("教室不存在");

  const count = await prisma.schedule.count({
    where: { classroomId: id, status: 0, deletedAt: null },
  });
  if (count > 0) throw new Error("该教室有未完成的排课，不能删除");

  return prisma.classroom.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
