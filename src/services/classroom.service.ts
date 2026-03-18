import { prisma } from "@/lib/prisma";
import type { CreateClassroomInput, UpdateClassroomInput } from "@/schemas/class";

/** 查询教室列表 */
export async function queryClassrooms(campusId?: string) {
  const where: Record<string, unknown> = { deletedAt: null };
  if (campusId) where.campusId = campusId;

  return prisma.classroom.findMany({
    where,
    orderBy: { sort: "asc" },
    include: {
      campus: { select: { id: true, name: true } },
      _count: { select: { schedules: true } },
    },
  });
}

/** 创建教室 */
export async function createClassroom(input: CreateClassroomInput) {
  return prisma.classroom.create({ data: input });
}

/** 更新教室 */
export async function updateClassroom(id: string, input: UpdateClassroomInput) {
  return prisma.classroom.update({ where: { id }, data: input });
}

/** 删除教室（软删除） */
export async function deleteClassroom(id: string) {
  // 检查是否有关联排课
  const count = await prisma.schedule.count({
    where: { classroomId: id, status: 0 },
  });
  if (count > 0) throw new Error("该教室有未完成的排课，不能删除");

  return prisma.classroom.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
