// 价格计算引擎 - 优惠券/优惠码/调价/定金抵扣
// 内部辅助模块，由 order-price.service.ts 调用

import { prisma } from "@/lib/prisma";
import type {
  PriceCalcItem,
  DiscountLogEntry,
  DiscountPolicyCalcEntry,
} from "./order-price.service";

// ========== 优惠政策（新版） ==========

/**
 * 应用优惠政策折扣
 * - type=1 (AMOUNT_OFF): 固定减免 policy.value（分）
 *   - scope=1 时仅对年报项（period≥160）生效
 * - type=2 (FIXED_PRICE): 特殊定价，policy.value 为单季价格（分）
 *   - 按课时数计算：fixedPrice = value × (period / 40)
 *   - 仅对课程项生效，商品项不参与
 *   - 适用于所有课时类型（季报、年报等）
 * 多个政策可累加，按 sort 顺序依次应用
 */
export async function applyDiscountPolicies(
  calcItems: PriceCalcItem[],
  discountPolicyIds: string[],
  currentPrice: number,
  discountLogs: DiscountLogEntry[],
  customAmounts: Record<string, number> = {}
): Promise<{
  currentPrice: number;
  policyEntries: DiscountPolicyCalcEntry[];
}> {
  const policies = await prisma.discountPolicy.findMany({
    where: { id: { in: discountPolicyIds }, status: 1 },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
  });

  const policyEntries: DiscountPolicyCalcEntry[] = [];

  for (const policy of policies) {
    let discount = 0;

    if (policy.type === 1) {
      // 固定减免：value=0 表示需要自定义金额输入
      const amount = policy.value > 0 ? policy.value : (customAmounts[policy.id] || 0);
      if (amount <= 0) continue; // 无金额则跳过
      // scope=1 时仅对年报项（period≥160）生效
      if (policy.scope === 1) {
        const annualTotal = calcItems
          .filter((i) => i.skuId !== null && i.period >= 160)
          .reduce((s, i) => s + i.payPrice, 0);
        discount = Math.min(amount, annualTotal, currentPrice);
      } else {
        discount = Math.min(amount, currentPrice);
      }
    } else if (policy.type === 2) {
      // 特殊定价：value 是单季价格（分），按 period/40 计算每项固定价
      // 仅对课程项生效，商品项不参与
      let totalCourseDiscount = 0;
      for (const item of calcItems) {
        if (item.skuId === null) continue; // 跳过商品项
        const quarters = item.period / 40;
        const fixedPrice = Math.round(policy.value * quarters) * item.quantity;
        const itemDiscount = Math.max(0, item.payPrice - fixedPrice);
        totalCourseDiscount += itemDiscount;
      }
      discount = Math.min(totalCourseDiscount, currentPrice);
    }

    if (discount > 0 && currentPrice > 0) {
      if (policy.type === 2) {
        // 特殊定价：精确分摊到每个课程项，商品项不受影响
        let remaining = discount;
        for (const item of calcItems) {
          if (item.skuId === null) continue;
          const quarters = item.period / 40;
          const fixedPrice = Math.round(policy.value * quarters) * item.quantity;
          const itemDiscount = Math.min(Math.max(0, item.payPrice - fixedPrice), remaining);
          item.discountPolicyPrice += itemDiscount;
          item.payPrice -= itemDiscount;
          remaining -= itemDiscount;
        }
      } else if (policy.type === 1 && policy.scope === 1) {
        // 固定减免+仅年报：仅从年报课程项中分摊
        const annualItems = calcItems.filter((i) => i.skuId !== null && i.period >= 160);
        const annualTotal = annualItems.reduce((s, i) => s + i.payPrice, 0);
        if (annualTotal > 0) {
          const ratio = discount / annualTotal;
          for (const item of annualItems) {
            const itemDiscount = Math.round(item.payPrice * ratio);
            item.discountPolicyPrice += itemDiscount;
            item.payPrice -= itemDiscount;
          }
        }
      } else {
        // 通用按比例分摊
        const ratio = discount / currentPrice;
        for (const item of calcItems) {
          const itemDiscount = Math.round(item.payPrice * ratio);
          item.discountPolicyPrice += itemDiscount;
          item.payPrice -= itemDiscount;
        }
      }

      discountLogs.push({
        discountType: 6,
        discountName: policy.name,
        discountId: policy.id,
        beforePrice: currentPrice,
        discountPrice: discount,
        afterPrice: currentPrice - discount,
      });

      policyEntries.push({
        policyId: policy.id,
        policyName: policy.name,
        discountAmount: discount,
      });

      currentPrice -= discount;
    }
  }

  return { currentPrice, policyEntries };
}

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
