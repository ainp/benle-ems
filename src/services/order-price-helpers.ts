// 价格计算引擎 - 优惠券/优惠码/调价/定金抵扣
// 内部辅助模块，由 order-price.service.ts 调用

import { prisma } from "@/lib/prisma";
import type {
  PriceCalcItem,
  PriceCalcPeriod,
  DiscountLogEntry,
  DiscountPolicyCalcEntry,
} from "./order-price.service";
import { SEASON_TUITION_WEIGHT, type SeasonCode } from "@/lib/season";

// ========== 优惠政策（新版） ==========

/**
 * 应用优惠政策折扣（Phase 3 按期分摊版）
 *
 * 语义：
 *  - applyTo = "textbook"（如二胎年报）：将所有符合 scope 的课程项中，所有期的 textbookPaid 置为 0
 *      → 减免额 = 清零前 sum(textbookPaid)
 *  - applyTo = "tuition" (默认):
 *      - type=1 固定减免：按期季节权重分摊（春/秋=2、暑/寒=1）到所有符合 scope 的期的 tuitionDiscount
 *      - type=2 特殊定价：value 是单季价格（如员工子女 ¥800/季）。季数由 buildCourseItems 算好放入 item.periodCount：
 *          每个 template 按 periodHours/40 折算季数后求和（0 template 时退化为 sku.period/40），
 *          最终 quarters = item.periodCount × item.quantity；超出 value × quarters 部分为减免
 *
 *  scope=1（仅年报）：过滤 period ≥ 160 的 items
 *  多个政策可累加，按 sort 顺序依次应用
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
    const applyTo = (policy as { applyTo?: string }).applyTo ?? "tuition";

    // 按 scope 过滤可用 item
    // 注意：type=2（特殊定价，如员工子女按季比例计算）不受 scope=1「仅年报可用」限制——
    // 它本身就是按"季数"等比缩放的，单期 SKU 也能算（quarters=1 → ¥800）
    const eligibleItems = (policy.scope === 1 && policy.type !== 2)
      ? calcItems.filter((i) => i.skuId !== null && i.period >= 160)
      : calcItems.filter((i) => i.skuId !== null);

    // ===== 分支 1：教材减免（如二胎年报） =====
    if (applyTo === "textbook") {
      let discount = 0;
      for (const item of eligibleItems) {
        for (const p of item.periods) {
          if (p.textbookPaid > 0) {
            discount += p.textbookPaid;
            item.discountPolicyPrice += p.textbookPaid;
            item.payPrice -= p.textbookPaid;
            p.textbookPaid = 0;
          }
        }
      }
      if (discount > 0) {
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
      continue;
    }

    // ===== 分支 2：学费减免 type=1（按季节权重分摊） =====
    if (policy.type === 1) {
      const amount = policy.value > 0 ? policy.value : (customAmounts[policy.id] || 0);
      if (amount <= 0) continue;

      // 收集所有符合条件的期 + 季节权重
      const allPeriods: { item: PriceCalcItem; period: PriceCalcPeriod; weight: number }[] = [];
      for (const item of eligibleItems) {
        for (const p of item.periods) {
          const w = SEASON_TUITION_WEIGHT[p.season as SeasonCode] ?? 1;
          allPeriods.push({ item, period: p, weight: w });
        }
      }
      if (allPeriods.length === 0) continue;

      const tuitionTotal = allPeriods.reduce((s, x) => s + x.period.tuition, 0);
      const discount = Math.min(amount, tuitionTotal, currentPrice);
      if (discount <= 0) continue;

      const totalWeight = allPeriods.reduce((s, x) => s + x.weight, 0);
      let remaining = discount;
      for (let i = 0; i < allPeriods.length; i++) {
        const { item, period, weight } = allPeriods[i];
        const isLast = i === allPeriods.length - 1;
        const rawShare = Math.floor((discount * weight) / totalWeight);
        const share = isLast ? remaining : Math.min(rawShare, period.tuition, remaining);
        if (share > 0) {
          period.tuitionDiscount += share;
          period.tuition -= share;
          item.discountPolicyPrice += share;
          item.payPrice -= share;
          remaining -= share;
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
      continue;
    }

    // ===== 分支 3：特殊定价 type=2（单季价×季数 的保底价） =====
    if (policy.type === 2) {
      // 季数由 buildCourseItems 计算后放入 item.periodCount（按 template.periodHours / 40 求和）
      // 例：30课时1期=1季；160课时1期=4季；4×40课时 rolling=4季；240课时8期=8季
      const calcQuarters = (item: PriceCalcItem) =>
        (item.periodCount || 1) * item.quantity;

      // 按 item 计算 "期望价格" = value × quarters（已含 quantity），超出部分为减免
      let totalCourseDiscount = 0;
      for (const item of eligibleItems) {
        const fixedPrice = Math.round(policy.value * calcQuarters(item));
        const itemDiscount = Math.max(0, item.payPrice - fixedPrice);
        totalCourseDiscount += itemDiscount;
      }
      const discount = Math.min(totalCourseDiscount, currentPrice);
      if (discount <= 0) continue;

      let remaining = discount;
      for (const item of eligibleItems) {
        const fixedPrice = Math.round(policy.value * calcQuarters(item));
        const itemDiscount = Math.min(Math.max(0, item.payPrice - fixedPrice), remaining);
        if (itemDiscount <= 0) continue;
        item.discountPolicyPrice += itemDiscount;
        item.payPrice -= itemDiscount;
        // 同步摊到期：按每期 tuition 比例
        const tuitionTotal = item.periods.reduce((s, p) => s + p.tuition, 0);
        if (tuitionTotal > 0) {
          let pRemain = itemDiscount;
          for (let j = 0; j < item.periods.length; j++) {
            const p = item.periods[j];
            const isLast = j === item.periods.length - 1;
            const share = isLast ? pRemain : Math.floor((itemDiscount * p.tuition) / tuitionTotal);
            const applied = Math.min(share, p.tuition, pRemain);
            p.tuitionDiscount += applied;
            p.tuition -= applied;
            pRemain -= applied;
          }
        }
        remaining -= itemDiscount;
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
