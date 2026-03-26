// 价格计算引擎 - 构建计算项 + 组合优惠
// 内部辅助模块，由 order-price.service.ts 调用

import { prisma } from "@/lib/prisma";
import type { PriceCalcItem, DiscountLogEntry } from "./order-price.service";

// ========== 构建计算项 ==========

/** 根据校区定价档位构建课程项 */
export async function buildCourseItems(
  inputItems: { skuId: string; quantity: number }[],
  priceTier: number
): Promise<PriceCalcItem[]> {
  if (inputItems.length === 0) return [];

  const skuIds = inputItems.map((i) => i.skuId);
  const skus = await prisma.courseSku.findMany({
    where: { id: { in: skuIds } },
    include: {
      course: { select: { id: true, name: true, seasonTag: true } },
    },
  });
  const skuMap = new Map(skus.map((s) => [s.id, s]));

  return inputItems.map((item) => {
    const sku = skuMap.get(item.skuId);
    if (!sku) throw new Error(`课时规格 ${item.skuId} 不存在`);
    const unitPrice =
      priceTier === 2 && sku.priceB != null ? sku.priceB : sku.price;
    const originalPrice = unitPrice * item.quantity;
    return {
      skuId: sku.id,
      courseId: sku.course.id,
      goodsId: null,
      courseName: sku.course.name,
      skuName: sku.name,
      period: sku.period * item.quantity,
      quantity: item.quantity,
      seasonTag: sku.course.seasonTag,
      originalPrice,
      combinationPrice: 0,
      couponPrice: 0,
      promotionCodePrice: 0,
      discountPolicyPrice: 0,
      adjustPrice: 0,
      payPrice: originalPrice,
    };
  });
}

/** 根据校区定价档位构建商品项 */
export async function buildGoodsItems(
  inputGoodsItems: { goodsId: string; quantity: number }[],
  priceTier: number
): Promise<PriceCalcItem[]> {
  if (inputGoodsItems.length === 0) return [];

  const goodsIds = inputGoodsItems.map((i) => i.goodsId);
  const goodsList = await prisma.goods.findMany({
    where: { id: { in: goodsIds }, deletedAt: null },
  });
  const goodsMap = new Map(goodsList.map((g) => [g.id, g]));

  return inputGoodsItems.map((item) => {
    const goods = goodsMap.get(item.goodsId);
    if (!goods) throw new Error(`商品 ${item.goodsId} 不存在`);
    const unitPrice =
      priceTier === 2 && goods.priceB != null ? goods.priceB : goods.price;
    const originalPrice = unitPrice * item.quantity;
    return {
      skuId: null,
      courseId: null,
      goodsId: goods.id,
      courseName: goods.name,
      skuName: null,
      period: 0,
      quantity: item.quantity,
      seasonTag: null,
      originalPrice,
      combinationPrice: 0,
      couponPrice: 0,
      promotionCodePrice: 0,
      discountPolicyPrice: 0,
      adjustPrice: 0,
      payPrice: originalPrice,
    };
  });
}

// ========== 组合优惠 ==========

/** 应用组合优惠 */
export async function applyCombination(
  calcItems: PriceCalcItem[],
  combinationId: string,
  currentPrice: number,
  discountLogs: DiscountLogEntry[]
): Promise<number> {
  const combo = await prisma.combination.findUnique({
    where: { id: combinationId, deletedAt: null, status: 1 },
    include: { skus: true },
  });
  if (!combo) return currentPrice;

  const now = new Date();
  const inRange =
    (!combo.startTime || now >= combo.startTime) &&
    (!combo.endTime || now <= combo.endTime);
  if (!inRange) return currentPrice;

  const comboSkuMap = new Map(
    combo.skus.map((cs) => [cs.skuId, cs.combinationPrice])
  );
  let comboDiscount = 0;

  for (const item of calcItems) {
    if (!item.skuId) continue; // 商品项不参与组合优惠
    const comboPrice = comboSkuMap.get(item.skuId);
    if (comboPrice !== undefined) {
      const discount = item.originalPrice - comboPrice;
      if (discount > 0) {
        item.combinationPrice = discount;
        item.payPrice -= discount;
        comboDiscount += discount;
      }
    }
  }

  if (comboDiscount > 0) {
    discountLogs.push({
      discountType: 1,
      discountName: combo.name,
      discountId: combo.id,
      beforePrice: currentPrice,
      discountPrice: comboDiscount,
      afterPrice: currentPrice - comboDiscount,
    });
    currentPrice -= comboDiscount;
  }

  return currentPrice;
}
