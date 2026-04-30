import { prisma } from "@/lib/prisma";
import type { CreateDiscountPolicyInput, UpdateDiscountPolicyInput } from "@/schemas/discount-policy";

// ========== 查询 ==========

/** 查询优惠政策列表 */
export async function queryDiscountPolicies(params: {
  status?: number;
  page?: number;
  pageSize?: number;
}) {
  const { status, page = 1, pageSize = 50 } = params;
  const where = { ...(status !== undefined && { status }) };

  const [items, total] = await Promise.all([
    prisma.discountPolicy.findMany({
      where,
      orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        approverUser: { select: { id: true, nickname: true } },
      },
    }),
    prisma.discountPolicy.count({ where }),
  ]);

  return { items, total };
}

/** 获取所有启用的优惠政策（供订单创建选择） */
export async function getActiveDiscountPolicies() {
  return prisma.discountPolicy.findMany({
    where: { status: 1 },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      type: true,
      value: true,
      scope: true,
      applyTo: true,
      needApproval: true,
      approverType: true,
      description: true,
    },
  });
}

/** 按 ID 获取优惠政策 */
export async function getDiscountPolicyById(id: string) {
  return prisma.discountPolicy.findUnique({
    where: { id },
    include: {
      approverUser: { select: { id: true, nickname: true } },
    },
  });
}

// ========== 创建/修改 ==========

/** 创建优惠政策 */
export async function createDiscountPolicy(input: CreateDiscountPolicyInput) {
  return prisma.discountPolicy.create({ data: input });
}

/** 更新优惠政策 */
export async function updateDiscountPolicy(id: string, input: UpdateDiscountPolicyInput) {
  return prisma.discountPolicy.update({ where: { id }, data: input });
}

/** 删除优惠政策（仅允许删除无订单引用的） */
export async function deleteDiscountPolicy(id: string) {
  const usageCount = await prisma.orderDiscount.count({
    where: { discountPolicyId: id },
  });
  if (usageCount > 0) {
    throw new Error("该政策已被订单使用，无法删除，请改为停用");
  }
  return prisma.discountPolicy.delete({ where: { id } });
}
