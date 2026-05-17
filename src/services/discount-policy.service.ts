import { prisma } from "@/lib/prisma";
import type {
  CreateDiscountPolicyInput,
  UpdateDiscountPolicyInput,
  DiscountPolicyTierInput,
} from "@/schemas/discount-policy";

// ========== 查询 ==========

/** 查询优惠政策列表 */
export async function queryDiscountPolicies(params: {
  status?: number;
  businessType?: "new" | "renew";
  page?: number;
  pageSize?: number;
}) {
  const { status, businessType, page = 1, pageSize = 50 } = params;
  const where = {
    ...(status !== undefined && { status }),
    ...(businessType !== undefined && { businessType }),
  };

  const [items, total] = await Promise.all([
    prisma.discountPolicy.findMany({
      where,
      orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        approverUser: { select: { id: true, nickname: true } },
        tiers: { orderBy: [{ priceTier: "asc" }, { minHours: "asc" }] },
      },
    }),
    prisma.discountPolicy.count({ where }),
  ]);

  return { items, total };
}

/**
 * 获取所有启用的优惠政策（供订单创建选择）
 * @param businessType 业务类型过滤；下单页据此只看招新/续费政策
 */
export async function getActiveDiscountPolicies(businessType?: "new" | "renew") {
  return prisma.discountPolicy.findMany({
    where: {
      status: 1,
      ...(businessType !== undefined && { businessType }),
    },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      type: true,
      value: true,
      valueB: true,
      scope: true,
      applyTo: true,
      businessType: true,
      needApproval: true,
      approverType: true,
      description: true,
      tiers: {
        select: { priceTier: true, minHours: true, maxHours: true, value: true },
        orderBy: [{ priceTier: "asc" }, { minHours: "asc" }],
      },
    },
  });
}

/** 按 ID 获取优惠政策 */
export async function getDiscountPolicyById(id: string) {
  return prisma.discountPolicy.findUnique({
    where: { id },
    include: {
      approverUser: { select: { id: true, nickname: true } },
      tiers: { orderBy: [{ priceTier: "asc" }, { minHours: "asc" }] },
    },
  });
}

// ========== 创建/修改 ==========

/** 创建优惠政策（含 tiers 子表） */
export async function createDiscountPolicy(input: CreateDiscountPolicyInput) {
  const { tiers, ...rest } = input;
  return prisma.discountPolicy.create({
    data: {
      ...rest,
      ...(input.type === 3 && tiers.length > 0 ? {
        tiers: { create: tiers.map(toTierData) },
      } : {}),
    },
    include: { tiers: true },
  });
}

/** 更新优惠政策（含 tiers 子表全量替换） */
export async function updateDiscountPolicy(id: string, input: UpdateDiscountPolicyInput) {
  const { tiers, ...rest } = input;
  return prisma.$transaction(async (tx) => {
    const policy = await tx.discountPolicy.update({ where: { id }, data: rest });
    // 仅当 tiers 字段被显式传入时才走子表替换（partial update 中 tiers 可能 undefined）
    if (tiers !== undefined) {
      await tx.discountPolicyTier.deleteMany({ where: { policyId: id } });
      if (policy.type === 3 && tiers.length > 0) {
        await tx.discountPolicyTier.createMany({
          data: tiers.map((t) => ({ ...toTierData(t), policyId: id })),
        });
      }
    }
    return tx.discountPolicy.findUnique({
      where: { id },
      include: { tiers: true },
    });
  });
}

/** 删除优惠政策（仅允许删除无订单引用的） */
export async function deleteDiscountPolicy(id: string) {
  const usageCount = await prisma.orderDiscount.count({
    where: { discountPolicyId: id },
  });
  if (usageCount > 0) {
    throw new Error("该政策已被订单使用，无法删除，请改为停用");
  }
  // tiers 由 onDelete: CASCADE 自动清理
  return prisma.discountPolicy.delete({ where: { id } });
}

// ========== helpers ==========

function toTierData(t: DiscountPolicyTierInput) {
  return {
    priceTier: t.priceTier,
    minHours: t.minHours,
    maxHours: t.maxHours ?? null,
    value: t.value,
  };
}
