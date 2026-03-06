import { prisma } from "@/lib/prisma";
import type {
  CreateClassInput,
  UpdateClassInput,
  ClassQueryInput,
} from "@/schemas/class";

/** 生成班级编号 */
function generateClassNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  const seq = String(Math.floor(Math.random() * 9999)).padStart(4, "0");
  return `C${date}${seq}`;
}

/** 查询班级列表 */
export async function queryClasses(input: ClassQueryInput) {
  const { campusId, courseId, status, keyword, page, pageSize, teacherUserId } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { deletedAt: null };
  if (campusId) where.campusId = campusId;
  if (courseId) where.courseId = courseId;
  if (status !== undefined) where.status = status;
  if (teacherUserId) where.teachers = { some: { userId: teacherUserId } };
  if (keyword) {
    where.OR = [
      { name: { contains: keyword, mode: "insensitive" } },
      { no: { contains: keyword, mode: "insensitive" } },
    ];
  }

  const [data, total] = await Promise.all([
    prisma.class.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        campus: { select: { id: true, name: true } },
        course: { select: { id: true, name: true } },
        category: { select: { id: true, name: true } },
        classroom: { select: { id: true, name: true } },
        teachers: {
          include: {
            user: { select: { id: true, nickname: true } },
          },
        },
        _count: { select: { schedules: true } },
      },
    }),
    prisma.class.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 获取班级详情 */
export async function getClassById(id: string) {
  return prisma.class.findUnique({
    where: { id, deletedAt: null },
    include: {
      campus: { select: { id: true, name: true } },
      course: { select: { id: true, name: true } },
      category: { select: { id: true, name: true } },
      classroom: { select: { id: true, name: true } },
      teachers: {
        include: {
          user: { select: { id: true, nickname: true } },
        },
      },
      templates: {
        orderBy: { dayOfWeek: "asc" },
        include: {
          teacher: { select: { id: true, nickname: true } },
          assistant: { select: { id: true, nickname: true } },
        },
      },
      _count: { select: { schedules: true, homeworks: true } },
    },
  });
}

/** 创建班级（事务：班级 + 教师关联） */
export async function createClass(input: CreateClassInput) {
  const { teacherIds, ...data } = input;
  const no = generateClassNo();

  return prisma.$transaction(async (tx) => {
    const cls = await tx.class.create({
      data: { ...data, no },
    });

    if (teacherIds && teacherIds.length > 0) {
      await tx.classTeacher.createMany({
        data: teacherIds.map((t) => ({
          classId: cls.id,
          userId: t.userId,
          type: t.type,
        })),
      });
    }

    return cls;
  });
}

/** 更新班级 */
export async function updateClass(id: string, input: UpdateClassInput) {
  const { teacherIds, ...data } = input;

  return prisma.$transaction(async (tx) => {
    const cls = await tx.class.update({
      where: { id },
      data,
    });

    // 重建教师关联
    if (teacherIds !== undefined) {
      await tx.classTeacher.deleteMany({ where: { classId: id } });
      if (teacherIds && teacherIds.length > 0) {
        await tx.classTeacher.createMany({
          data: teacherIds.map((t) => ({
            classId: id,
            userId: t.userId,
            type: t.type,
          })),
        });
      }
    }

    return cls;
  });
}

/** 删除班级（软删除） */
export async function deleteClass(id: string) {
  const count = await prisma.schedule.count({
    where: { classId: id, status: 0 },
  });
  if (count > 0) throw new Error("该班级有未完成的排课，不能删除");

  return prisma.class.update({
    where: { id },
    data: { deletedAt: new Date(), status: 0 },
  });
}

/** 获取所有班级（下拉简要） */
export async function getAllClassesSimple(campusId?: string) {
  const where: Record<string, unknown> = { deletedAt: null, status: 1 };
  if (campusId) where.campusId = campusId;

  return prisma.class.findMany({
    where,
    select: { id: true, no: true, name: true, courseId: true, campusId: true },
    orderBy: { createdAt: "desc" },
  });
}
