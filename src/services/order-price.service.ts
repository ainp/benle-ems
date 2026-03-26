// 价格计算引擎 - 类型定义 + 主函数
// 各折扣步骤的实现在 order-price-helpers.ts

import { prisma } from "@/lib/prisma";
import type { PriceCalcInput } from "@/schemas/order";
import {
  buildCourseItems,
  buildGoodsItems,
  applyCombination,
} from "./order-price-builders";
import {
  applyDiscountPolicies,
  applyCoupons,
  applyPromotionCode,
  applyAdjustPrice,
  applyDeposits,
} from "./order-price-helpers";

// ========== 价格计算相关类型 ==========

export interface PriceCalcItem {
  skuId: string | null;
  courseId: string | null;
  goodsId: string | null;
  courseName: string;
  skuName: string | null;
  period: number;
  quantity: number;
  seasonTag: string | null;
  originalPrice: number; // 单价 × 数量（分）
  combinationPrice: number;
  couponPrice: number;
  promotionCodePrice: number;
  discountPolicyPrice: number;
  adjustPrice: number;
  payPrice: number;
}

export interface DiscountLogEntry {
  discountType: number; // 1=组合 2=券 3=码 4=调价 5=定金 6=优惠政策
  discountName: string;
  discountId: string | null;
  beforePrice: number;
  discountPrice: number;
  afterPrice: number;
}

export interface DiscountPolicyCalcEntry {
  policyId: string;
  policyName: string;
  discountAmount: number;
}

export interface PriceCalcResult {
  items: PriceCalcItem[];
  totalPrice: number;
  discountPrice: number;
  adjustPrice: number;
  depositPrice: number;
  payPrice: number;
  discountLogs: DiscountLogEntry[];
  discountPolicies: DiscountPolicyCalcEntry[]; // 各优惠政策明细
}

// ========== 价格计算引擎 ==========

/**
 * 价格计算引擎
 *
 * 计算顺序：组合优惠 → 优惠券 → 优惠码 → 调价 → 定金抵扣
 * 最终价格 ≥ 0
 */
export async function calculatePrice(
  input: PriceCalcInput
): Promise<PriceCalcResult> {
  const {
    items: inputItems,
    goodsItems: inputGoodsItems = [],
    studentId,
    campusId,
  } = input;
  const discountLogs: DiscountLogEntry[] = [];

  // 查询校区定价档位
  const campus = await prisma.campus.findUnique({
    where: { id: campusId },
    select: { priceTier: true },
  });
  const priceTier = campus?.priceTier ?? 1;

  // 构建计算项
  const courseItems = await buildCourseItems(inputItems, priceTier);
  const goodsCalcItems = await buildGoodsItems(inputGoodsItems, priceTier);
  const calcItems = [...courseItems, ...goodsCalcItems];

  const totalPrice = calcItems.reduce((s, i) => s + i.originalPrice, 0);
  let currentPrice = totalPrice;

  // 0. 优惠政策（新版，与旧版组合/券/码互斥：新订单用政策，旧订单用组合/券/码）
  let policyEntries: DiscountPolicyCalcEntry[] = [];
  const discountPolicyIds = input.discountPolicyIds ?? [];
  if (discountPolicyIds.length > 0) {
    const customAmounts = input.discountPolicyAmounts ?? {};
    const result = await applyDiscountPolicies(
      calcItems, discountPolicyIds, currentPrice, discountLogs, customAmounts
    );
    currentPrice = result.currentPrice;
    policyEntries = result.policyEntries;
  }

  // 1. 组合优惠（旧版，新订单不再使用）
  if (input.combinationId) {
    currentPrice = await applyCombination(
      calcItems, input.combinationId, currentPrice, discountLogs
    );
  }

  // 2. 优惠券
  if (input.couponIds && input.couponIds.length > 0) {
    currentPrice = await applyCoupons(
      calcItems, input.couponIds, studentId, currentPrice, discountLogs
    );
  }

  // 3. 优惠码
  if (input.promotionCode) {
    currentPrice = await applyPromotionCode(
      calcItems, input.promotionCode, campusId, currentPrice, discountLogs
    );
  }

  // 4. 手工调价
  const adjustPrice = input.adjustPrice || 0;
  if (adjustPrice !== 0) {
    currentPrice = applyAdjustPrice(
      calcItems, adjustPrice, currentPrice, discountLogs
    );
  }

  // 5. 定金抵扣
  let depositPrice = 0;
  const depositIds = input.depositIds ?? [];
  if (depositIds.length > 0) {
    const result = await applyDeposits(depositIds, currentPrice, discountLogs);
    depositPrice = result.depositPrice;
    currentPrice = result.currentPrice;
  }

  // 确保每项 payPrice ≥ 0
  for (const item of calcItems) {
    item.payPrice = Math.max(0, item.payPrice);
  }

  const totalDiscount =
    discountLogs.reduce((s, l) => s + l.discountPrice, 0) -
    (adjustPrice > 0 ? adjustPrice : 0); // 加价不算折扣

  return {
    items: calcItems,
    totalPrice,
    discountPrice: totalDiscount > 0 ? totalDiscount : 0,
    adjustPrice,
    depositPrice,
    payPrice: Math.max(0, currentPrice),
    discountLogs,
    discountPolicies: policyEntries,
  };
}
