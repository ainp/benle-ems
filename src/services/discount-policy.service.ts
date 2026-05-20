import { prisma } from "@/lib/prisma";
import type {
  CreateDiscountPolicyInput,
  UpdateDiscountPolicyInput,
} from "@/schemas/discount-policy";
import {
  upsertDiscountPolicyDoc,
  deleteDiscountPolicyDoc,
  fireSearchSync,
} from "./search.service";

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
  const created = await prisma.discountPolicy.create({ data: input });
  fireSearchSync(`upsertDiscountPolicyDoc(create)`, upsertDiscountPolicyDoc(created.id));
  return created;
}

/** 更新优惠政策 */
export async function updateDiscountPolicy(id: string, input: UpdateDiscountPolicyInput) {
  const updated = await prisma.discountPolicy.update({ where: { id }, data: input });
  fireSearchSync(`upsertDiscountPolicyDoc(update)`, upsertDiscountPolicyDoc(id));
  return updated;
}

/** 删除优惠政策（仅允许删除无订单引用、无 SKU 绑定的） */
export async function deleteDiscountPolicy(id: string) {
  const [usageCount, skuCount] = await Promise.all([
    prisma.orderDiscount.count({ where: { discountPolicyId: id } }),
    prisma.courseSku.count({ where: { renewalDiscountPolicyId: id } }),
  ]);
  if (usageCount > 0) {
    throw new Error("该政策已被订单使用，无法删除，请改为停用");
  }
  if (skuCount > 0) {
    throw new Error(`该续费政策被 ${skuCount} 个课程规格(SKU)绑定为续费档位，请先在 SKU 表单中解除绑定再删除`);
  }
  const deleted = await prisma.discountPolicy.delete({ where: { id } });
  fireSearchSync(`deleteDiscountPolicyDoc(${id})`, deleteDiscountPolicyDoc(id));
  return deleted;
}
