import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type {
  CreateCourseInput, UpdateCourseInput, CreateSkuInput, UpdateSkuInput,
  PeriodTemplateInput, CourseQueryInput,
} from "@/schemas/course";
import {
  upsertCourseSkuDoc, deleteCourseSkuDoc,
  fireSearchSync,
} from "./search.service";
import { getDualAccountRootCategoryIds } from "@/lib/account-type";

// ========== 课程 SPU ==========

const SKU_WITH_TEMPLATES_SELECT = {
  id: true, name: true, price: true, priceB: true, period: true, kind: true, seasonality: true, sort: true,
  availableCampusIds: true, isAnnualPlan: true, renewalDiscountPolicyId: true,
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

/** 校验 SKU 绑定的续费政策合法性：必须是 type=3 + status=1 + businessType=renew */
async function assertRenewalPolicyValid(
  tx: Prisma.TransactionClient,
  policyId: string | null | undefined,
) {
  if (!policyId) return;
  const p = await tx.discountPolicy.findUnique({
    where: { id: policyId },
    select: { id: true, type: true, status: true, businessType: true },
  });
  if (!p) throw new Error("绑定的续费政策不存在");
  if (p.type !== 3) throw new Error("绑定的政策不是续费优惠类型（type 必须为 3）");
  if (p.businessType !== "renew") throw new Error("绑定的政策业务类型不是续费");
  if (p.status !== 1) throw new Error("绑定的续费政策已停用，请改选启用的政策");
}

/** 添加 SKU（含期模板，事务内） */
export async function createSku(input: CreateSkuInput) {
  const period = sumPeriod(input.periodTemplates);
  const sku = await runScopedTx(async (tx) => {
    await assertRenewalPolicyValid(tx, input.renewalDiscountPolicyId);
    return tx.courseSku.create({
      data: {
        courseId: input.courseId,
        name: input.name,
        price: input.price ?? null,
        priceB: input.priceB ?? null,
        kind: input.kind ?? "normal",
        seasonality: input.seasonality ?? "seasonal",
        isAnnualPlan: input.isAnnualPlan ?? false,
        renewalDiscountPolicyId: input.renewalDiscountPolicyId ?? null,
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
  fireSearchSync(`upsertCourseSkuDoc(create)`, upsertCourseSkuDoc(sku.id));
  return sku;
}

/** 更新 SKU（含期模板，整批替换，事务内） */
export async function updateSku(id: string, input: UpdateSkuInput) {
  const period = sumPeriod(input.periodTemplates);
  const sku = await runScopedTx(async (tx) => {
    await assertRenewalPolicyValid(tx, input.renewalDiscountPolicyId);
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
        renewalDiscountPolicyId: input.renewalDiscountPolicyId ?? null,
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
  fireSearchSync(`upsertCourseSkuDoc(update)`, upsertCourseSkuDoc(id));
  return sku;
}

/** 删除 SKU */
export async function deleteSku(id: string) {
  const orderCount = await prisma.orderItem.count({ where: { skuId: id } });
  if (orderCount > 0) throw new Error("该规格已被订单使用，无法删除");
  const deleted = await prisma.courseSku.delete({ where: { id } });
  fireSearchSync(`deleteCourseSkuDoc(${id})`, deleteCourseSkuDoc(id));
  return deleted;
}

/** 获取全部课程简要（下拉框用） */
export async function getAllCoursesSimple() {
  const courses = await prisma.course.findMany({
    where: { deletedAt: null, status: 1 },
    select: {
      id: true, name: true, categoryId: true,
      category: { select: { id: true, name: true, parentId: true } },
      // 下单/排课选课入口：仅带出上架 SKU（status=1），下架/回收规格不可被选下单
      skus: { where: { status: 1 }, select: SKU_WITH_TEMPLATES_SELECT, orderBy: SKU_ORDER_BY },
    },
    orderBy: { sort: "asc" },
  });
  // 现行体系标记:顶级品类(category.parentId ?? categoryId)命中双账户白名单 → isDualAccount=true
  // 供班级表单前端分流(现行=正规/假期账户选择;历史=季节笛卡尔积)
  const whitelist = new Set(await getDualAccountRootCategoryIds());
  return courses.map((c) => ({
    ...c,
    isDualAccount: whitelist.has(c.category?.parentId ?? c.categoryId),
  }));
}
