import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type {
  CreateCourseInput, UpdateCourseInput, CreateSkuInput, UpdateSkuInput,
  PeriodTemplateInput, CourseQueryInput,
} from "@/schemas/course";

// ========== 课程 SPU ==========

const SKU_WITH_TEMPLATES_SELECT = {
  id: true, name: true, price: true, priceB: true, period: true, kind: true, seasonality: true, sort: true,
  availableCampusIds: true, isAnnualPlan: true,
  periodTemplates: {
    orderBy: { seqNo: "asc" as const },
    select: {
      id: true, seqNo: true, allowedSeasons: true, periodHours: true,
      tuition: true, tuitionB: true,
      textbookGoodsId: true, textbookPrice: true, textbookPriceB: true,
    },
  },
} as const;

/** SKU 列表统一排序：sort 升序，sort 相同时按 period 升序（兼容旧数据 sort=0） */
const SKU_ORDER_BY = [{ sort: "asc" as const }, { period: "asc" as const }];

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
        skus: { select: SKU_WITH_TEMPLATES_SELECT, orderBy: SKU_ORDER_BY },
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
      skus: { select: SKU_WITH_TEMPLATES_SELECT, orderBy: SKU_ORDER_BY },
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
    include: {
      category: { select: { id: true, name: true } },
      skus: { select: SKU_WITH_TEMPLATES_SELECT },
    },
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

function buildTemplateCreateData(templates: PeriodTemplateInput[]) {
  return templates.map((t) => ({
    seqNo: t.seqNo,
    allowedSeasons: t.allowedSeasons.join(","),
    periodHours: t.periodHours,
    tuition: t.tuition ?? null,
    tuitionB: t.tuitionB ?? null,
    textbookGoodsId: t.textbookGoodsId ?? null,
    textbookPrice: t.textbookPrice ?? null,
    textbookPriceB: t.textbookPriceB ?? null,
  }));
}

function sumPeriod(templates: PeriodTemplateInput[]) {
  return templates.reduce((s, t) => s + t.periodHours, 0);
}

/** 添加 SKU（含期模板，事务内） */
export async function createSku(input: CreateSkuInput) {
  const period = sumPeriod(input.periodTemplates);
  return prisma.$transaction(async (tx) => {
    return tx.courseSku.create({
      data: {
        courseId: input.courseId,
        name: input.name,
        price: input.price ?? null,
        priceB: input.priceB ?? null,
        kind: input.kind ?? "normal",
        seasonality: input.seasonality ?? "seasonal",
        isAnnualPlan: input.isAnnualPlan ?? false,
        sort: input.sort ?? 0,
        availableCampusIds: input.availableCampusIds && input.availableCampusIds.length > 0
          ? input.availableCampusIds
          : Prisma.JsonNull,
        period,
        periodTemplates: {
          create: buildTemplateCreateData(input.periodTemplates),
        },
      },
      select: SKU_WITH_TEMPLATES_SELECT,
    });
  });
}

/** 更新 SKU（含期模板，整批替换，事务内） */
export async function updateSku(id: string, input: UpdateSkuInput) {
  const period = sumPeriod(input.periodTemplates);
  return prisma.$transaction(async (tx) => {
    await tx.courseSkuPeriodTemplate.deleteMany({ where: { skuId: id } });
    return tx.courseSku.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        price: input.price ?? null,
        priceB: input.priceB ?? null,
        kind: input.kind ?? "normal",
        seasonality: input.seasonality ?? "seasonal",
        isAnnualPlan: input.isAnnualPlan ?? false,
        sort: input.sort ?? 0,
        availableCampusIds: input.availableCampusIds && input.availableCampusIds.length > 0
          ? input.availableCampusIds
          : Prisma.JsonNull,
        period,
        periodTemplates: {
          create: buildTemplateCreateData(input.periodTemplates),
        },
      },
      select: SKU_WITH_TEMPLATES_SELECT,
    });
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
      skus: { select: SKU_WITH_TEMPLATES_SELECT, orderBy: SKU_ORDER_BY },
    },
    orderBy: { sort: "asc" },
  });
}
