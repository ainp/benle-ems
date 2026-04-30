import { prisma } from "@/lib/prisma";
import type { CreateGoodsInput, UpdateGoodsInput } from "@/schemas/goods";

/** 查询商品列表 */
export async function queryGoods(categoryType?: string) {
  return prisma.goods.findMany({
    where: { deletedAt: null, ...(categoryType && { categoryType }) },
    orderBy: [{ sort: "asc" }, { createdAt: "desc" }],
  });
}

/** 获取上架商品简要（下拉框用） */
export async function getGoodsSimple(categoryType?: string) {
  return prisma.goods.findMany({
    where: { deletedAt: null, status: 1, ...(categoryType && { categoryType }) },
    select: { id: true, name: true, categoryType: true, price: true, priceB: true },
    orderBy: [{ sort: "asc" }],
  });
}

/** 创建商品 */
export async function createGoods(input: CreateGoodsInput) {
  return prisma.goods.create({ data: input });
}

/** 更新商品 */
export async function updateGoods(id: string, input: UpdateGoodsInput) {
  return prisma.goods.update({
    where: { id },
    data: input,
  });
}

/** 删除商品（软删除） */
export async function deleteGoods(id: string) {
  // 检查是否有关联订单项
  const orderCount = await prisma.orderItem.count({ where: { goodsId: id } });
  if (orderCount > 0) throw new Error("该商品已被订单使用，无法删除");

  return prisma.goods.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
