import { prisma } from "@/lib/prisma";
import type {
  CreateCouponTemplateInput,
  IssueCouponInput,
  CouponQueryInput,
} from "@/schemas/promotion";

// ========== 优惠券模板 ==========

/** 查询优惠券模板 */
export async function queryCouponTemplates(campusId?: string) {
  const where: Record<string, unknown> = {};
  if (campusId) where.campusId = campusId;

  return prisma.couponTemplate.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      campus: { select: { id: true, name: true } },
      _count: { select: { coupons: true } },
    },
  });
}

/** 创建优惠券模板 */
export async function createCouponTemplate(input: CreateCouponTemplateInput) {
  const { startDate, endDate, ...data } = input;
  return prisma.couponTemplate.create({
    data: {
      ...data,
      startDate: startDate ? new Date(startDate) : undefined,
      endDate: endDate ? new Date(endDate) : undefined,
    },
  });
}

// ========== 优惠券发放 ==========

/** 向学生发放优惠券 */
export async function issueCoupons(input: IssueCouponInput) {
  const template = await prisma.couponTemplate.findUnique({
    where: { id: input.templateId },
  });
  if (!template) throw new Error("优惠券模板不存在");

  // 计算有效期
  let startDate: Date | undefined;
  let endDate: Date | undefined;

  if (template.lifespanType === 1) {
    startDate = template.startDate || undefined;
    endDate = template.endDate || undefined;
  } else if (template.lifespanType === 2 && template.lifespanDays) {
    startDate = new Date();
    endDate = new Date(Date.now() + template.lifespanDays * 86400000);
  }

  const coupons = await prisma.coupon.createManyAndReturn({
    data: input.studentIds.map((studentId) => ({
      templateId: template.id,
      name: template.name,
      studentId,
      campusId: input.campusId || template.campusId,
      status: 1,
      startDate,
      endDate,
      concessionType: template.concessionType,
      allowParallel: template.allowParallel,
      fullAmount: template.fullAmount,
      deductAmount: template.deductAmount,
      discount: template.discount,
    })),
  });

  return { issued: coupons.length };
}

/** 查询优惠券 */
export async function queryCoupons(input: CouponQueryInput) {
  const { studentId, status, campusId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (studentId) where.studentId = studentId;
  if (status !== undefined) where.status = status;
  if (campusId) where.campusId = campusId;

  const [data, total] = await Promise.all([
    prisma.coupon.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        template: { select: { id: true, name: true } },
      },
    }),
    prisma.coupon.count({ where }),
  ]);

  return { data, total, page, pageSize };
}
