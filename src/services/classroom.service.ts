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
      _count: { select: { schedules: { where: { status: { not: 2 }, deletedAt: null } } } },
    },
  });
}

/** 创建教室 */
export async function createClassroom(input: CreateClassroomInput) {
  return prisma.classroom.create({ data: input });
}

/** 更新教室 */
export async function updateClassroom(id: string, input: UpdateClassroomInput) {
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

/** 删除教室（软删除） */
export async function deleteClassroom(id: string) {
  const count = await prisma.schedule.count({
    where: { classroomId: id, status: 0, deletedAt: null },
  });
  if (count > 0) throw new Error("该教室有未完成的排课，不能删除");

  return prisma.classroom.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
