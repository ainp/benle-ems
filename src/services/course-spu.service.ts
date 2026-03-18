import { prisma } from "@/lib/prisma";
import type {
  CreateCourseInput, UpdateCourseInput, CreateSkuInput, CourseQueryInput,
} from "@/schemas/course";

// ========== 课程 SPU ==========

/** 查询课程列表 */
export async function queryCourses(input: CourseQueryInput) {
  const { categoryId, keyword, page, pageSize } = input;
  const skip = (page - 1) * pageSize;
  const where = {
    deletedAt: null,
    ...(categoryId && { categoryId }),
    ...(keyword && { name: { contains: keyword, mode: "insensitive" as const } }),
  };
  const [data, total] = await Promise.all([
    prisma.course.findMany({
      where, skip, take: pageSize, orderBy: { sort: "asc" },
      include: {
        category: { select: { id: true, name: true } },
        skus: { orderBy: { period: "asc" } },
        _count: { select: { orderItems: true, classes: true } },
      },
    }),
    prisma.course.count({ where }),
  ]);
  return { data, total, page, pageSize };
}

/** 获取课程详情 */
export async function getCourseById(id: string) {
  return prisma.course.findFirst({
    where: { id, deletedAt: null },
    include: {
      category: { select: { id: true, name: true } },
      skus: { orderBy: { period: "asc" } },
    },
  });
}

/** 创建课程 */
export async function createCourse(input: CreateCourseInput) {
  return prisma.course.create({
    data: {
      name: input.name, categoryId: input.categoryId,
      seasonTag: input.seasonTag, description: input.description,
      picUrl: input.picUrl, status: input.status,
    },
    include: { category: { select: { id: true, name: true } }, skus: true },
  });
}

/** 更新课程 */
export async function updateCourse(id: string, input: UpdateCourseInput) {
  return prisma.course.update({
    where: { id },
    data: {
      ...(input.name && { name: input.name }),
      ...(input.categoryId && { categoryId: input.categoryId }),
      ...(input.seasonTag !== undefined && { seasonTag: input.seasonTag }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.picUrl !== undefined && { picUrl: input.picUrl }),
      ...(input.status !== undefined && { status: input.status }),
    },
  });
}

/** 删除课程（软删除） */
export async function deleteCourse(id: string) {
  return prisma.course.update({ where: { id }, data: { deletedAt: new Date() } });
}

// ========== 课程 SKU ==========

/** 添加 SKU */
export async function createSku(input: CreateSkuInput) {
  return prisma.courseSku.create({
    data: { courseId: input.courseId, name: input.name, price: input.price, period: input.period },
  });
}

/** 更新 SKU */
export async function updateSku(id: string, input: Partial<CreateSkuInput>) {
  return prisma.courseSku.update({
    where: { id },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.price !== undefined && { price: input.price }),
      ...(input.period !== undefined && { period: input.period }),
    },
  });
}

/** 删除 SKU */
export async function deleteSku(id: string) {
  const orderCount = await prisma.orderItem.count({ where: { skuId: id } });
  if (orderCount > 0) throw new Error("该规格已被订单使用，无法删除");
  return prisma.courseSku.delete({ where: { id } });
}

/** 获取全部课程简要（下拉框用） */
export async function getAllCoursesSimple() {
  return prisma.course.findMany({
    where: { deletedAt: null, status: 1 },
    select: {
      id: true, name: true, categoryId: true,
      category: { select: { id: true, name: true } },
      skus: {
        select: { id: true, name: true, price: true, priceB: true, period: true },
        orderBy: { period: "asc" },
      },
    },
    orderBy: { sort: "asc" },
  });
}
