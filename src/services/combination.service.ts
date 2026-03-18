import { prisma } from "@/lib/prisma";
import type {
  CreateCombinationInput,
  CombinationQueryInput,
} from "@/schemas/promotion";

// ========== 组合优惠 ==========

/** 查询组合优惠 */
export async function queryCombinations(input: CombinationQueryInput) {
  const { campusId, status, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { deletedAt: null };
  if (campusId) where.campusId = campusId;
  if (status !== undefined) where.status = status;

  const [data, total] = await Promise.all([
    prisma.combination.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        campus: { select: { id: true, name: true } },
        skus: {
          include: {
            sku: {
              select: { id: true, name: true, price: true, period: true, course: { select: { name: true } } },
            },
          },
        },
      },
    }),
    prisma.combination.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 创建组合优惠 */
export async function createCombination(input: CreateCombinationInput) {
  const { skus, startTime, endTime, ...data } = input;

  return prisma.$transaction(async (tx) => {
    const combo = await tx.combination.create({
      data: {
        ...data,
        startTime: startTime ? new Date(startTime) : undefined,
        endTime: endTime ? new Date(endTime) : undefined,
      },
    });

    await tx.combinationSku.createMany({
      data: skus.map((s) => ({
        combinationId: combo.id,
        skuId: s.skuId,
        combinationPrice: s.combinationPrice,
      })),
    });

    return combo;
  });
}

/** 删除组合优惠（软删除） */
export async function deleteCombination(id: string) {
  return prisma.combination.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
