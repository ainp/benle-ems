// 价格计算引擎 - 优惠券/优惠码/调价/定金抵扣
// 内部辅助模块，由 order-price.service.ts 调用

import { prisma } from "@/lib/prisma";
import type { PriceCalcItem, DiscountLogEntry } from "./order-price.service";

// ========== 优惠券 ==========

/** 应用优惠券折扣 */
export async function applyCoupons(
  calcItems: PriceCalcItem[],
  couponIds: string[],
  studentId: string,
  currentPrice: number,
  discountLogs: DiscountLogEntry[]
): Promise<number> {
  const coupons = await prisma.coupon.findMany({
    where: { id: { in: couponIds }, studentId, status: 1 },
  });

  for (const coupon of coupons) {
    const now = new Date();
    if (coupon.endDate && now > coupon.endDate) continue;
    if (coupon.startDate && now < coupon.startDate) continue;
    if (coupon.fullAmount > 0 && currentPrice < coupon.fullAmount) continue;

    let discount = 0;
    if (coupon.concessionType === 1) {
      discount = Math.min(coupon.deductAmount, currentPrice);
    } else if (coupon.concessionType === 2 && coupon.discount) {
      discount = Math.round(currentPrice * (1 - coupon.discount));
    }

    if (discount > 0) {
      const ratio = discount / currentPrice;
      for (const item of calcItems) {
        const itemDiscount = Math.round(item.payPrice * ratio);
        item.couponPrice += itemDiscount;
        item.payPrice -= itemDiscount;
      }
      discountLogs.push({
        discountType: 2,
        discountName: coupon.name,
        discountId: coupon.id,
        beforePrice: currentPrice,
        discountPrice: discount,
        afterPrice: currentPrice - discount,
      });
      currentPrice -= discount;
    }
  }
  return currentPrice;
}

// ========== 优惠码 ==========

/** 应用优惠码折扣 */
export async function applyPromotionCode(
  calcItems: PriceCalcItem[],
  promotionCode: string,
  campusId: string,
  currentPrice: number,
  discountLogs: DiscountLogEntry[]
): Promise<number> {
  const code = await prisma.promotionCode.findUnique({
    where: { code: promotionCode, status: 1 },
  });
  if (!code) return currentPrice;

  const now = new Date();
  const valid = !code.endDate || now <= code.endDate;
  const campusOk = !code.campusId || code.campusId === campusId;
  if (!valid || !campusOk) return currentPrice;
  if (code.fullAmount > 0 && currentPrice < code.fullAmount) return currentPrice;

  let discount = 0;
  if (code.concessionType === 1) {
    discount = Math.min(code.deductAmount, currentPrice);
  } else if (code.discount) {
    discount = Math.round(currentPrice * (1 - code.discount));
  }

  if (discount > 0) {
    const ratio = discount / currentPrice;
    for (const item of calcItems) {
      const itemDiscount = Math.round(item.payPrice * ratio);
      item.promotionCodePrice += itemDiscount;
      item.payPrice -= itemDiscount;
    }
    discountLogs.push({
      discountType: 3,
      discountName: `优惠码 ${code.code}`,
      discountId: code.id,
      beforePrice: currentPrice,
      discountPrice: discount,
      afterPrice: currentPrice - discount,
    });
    currentPrice -= discount;
  }
  return currentPrice;
}

// ========== 手工调价 ==========

/** 应用手工调价 */
export function applyAdjustPrice(
  calcItems: PriceCalcItem[],
  adjustPrice: number,
  currentPrice: number,
  discountLogs: DiscountLogEntry[]
): number {
  if (currentPrice > 0) {
    const ratio = adjustPrice / currentPrice;
    for (const item of calcItems) {
      const itemAdjust = Math.round(item.payPrice * ratio);
      item.adjustPrice = itemAdjust;
      item.payPrice += itemAdjust;
    }
  }
  discountLogs.push({
    discountType: 4,
    discountName: adjustPrice < 0 ? "手工减价" : "手工加价",
    discountId: null,
    beforePrice: currentPrice,
    discountPrice: Math.abs(adjustPrice),
    afterPrice: Math.max(0, currentPrice + adjustPrice),
  });
  return Math.max(0, currentPrice + adjustPrice);
}

// ========== 定金抵扣 ==========

/** 应用定金抵扣 */
export async function applyDeposits(
  depositIds: string[],
  currentPrice: number,
  discountLogs: DiscountLogEntry[]
): Promise<{ depositPrice: number; currentPrice: number }> {
  const deposits = await prisma.deposit.findMany({
    where: { id: { in: depositIds }, status: 1 },
  });
  const depositPrice = Math.min(
    deposits.reduce((s, d) => s + d.amount, 0),
    currentPrice
  );
  currentPrice -= depositPrice;

  if (depositPrice > 0) {
    discountLogs.push({
      discountType: 5,
      discountName: `定金抵扣（${deposits.length}笔）`,
      discountId: null,
      beforePrice: currentPrice + depositPrice,
      discountPrice: depositPrice,
      afterPrice: currentPrice,
    });
  }
  return { depositPrice, currentPrice };
}
