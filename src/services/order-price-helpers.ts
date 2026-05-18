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
 * 内部：把一笔总减免摊到一组 period（先学费按季节权重摊、溢出按教材原价比例摊到教材）
 *
 * - 学费段：按 `SEASON_TUITION_WEIGHT`（春/秋=2、暑/寒=1）做整数 floor 分摊，末位补尾
 * - 教材段：仅当 `includeTextbook=true` 且学费段未吃光 totalDiscount 时启用，按教材原价（快照）比例分摊
 * - 同步更新 `item.discountPolicyPrice` / `item.payPrice`，避免调用方双减
 *
 * @returns 实际摊掉的金额（≤ totalDiscount，且 ≤ tuitionTotal[+textbookTotal]）
 */
function distributeDiscountAcrossPeriods(
  entries: { item: PriceCalcItem; period: PriceCalcPeriod; weight: number }[],
  totalDiscount: number,
  options: { includeTextbook: boolean }
): number {
  if (totalDiscount <= 0 || entries.length === 0) return 0;
  let applied = 0;

  // ---- Step 1: 摊学费（按季节权重）----
  const tuitionTotal = entries.reduce((s, x) => s + x.period.tuition, 0);
  const tuitionApply = Math.min(totalDiscount, tuitionTotal);
  if (tuitionApply > 0) {
    const totalWeight = entries.reduce((s, x) => s + x.weight, 0);
    let remaining = tuitionApply;
    for (let i = 0; i < entries.length; i++) {
      const { item, period, weight } = entries[i];
      const isLast = i === entries.length - 1;
      const rawShare = totalWeight > 0 ? Math.floor((tuitionApply * weight) / totalWeight) : 0;
      const share = isLast ? remaining : Math.min(rawShare, period.tuition, remaining);
      if (share > 0) {
        period.tuitionDiscount += share;
        period.tuition -= share;
        item.discountPolicyPrice += share;
        item.payPrice -= share;
        remaining -= share;
        applied += share;
      }
    }
  }

  // ---- Step 2: 溢出摊教材（按教材原价快照比例）----
  const leftover = totalDiscount - applied;
  if (options.includeTextbook && leftover > 0) {
    const tbSnap = entries
      .filter((x) => x.period.textbookPaid > 0)
      .map((x) => ({ item: x.item, period: x.period, original: x.period.textbookPaid }));
    const tbTotal = tbSnap.reduce((s, x) => s + x.original, 0);
    if (tbTotal > 0) {
      const tbApply = Math.min(leftover, tbTotal);
      let remaining = tbApply;
      for (let i = 0; i < tbSnap.length; i++) {
        const { item, period, original } = tbSnap[i];
        const isLast = i === tbSnap.length - 1;
        const rawShare = Math.floor((tbApply * original) / tbTotal);
        const share = isLast ? remaining : Math.min(rawShare, original, remaining);
        if (share > 0) {
          period.textbookDiscount += share;
          period.textbookPaid -= share;
          item.discountPolicyPrice += share;
          item.payPrice -= share;
          remaining -= share;
          applied += share;
        }
      }
    }
  }

  return applied;
}

/**
 * 应用优惠政策折扣。
 *
 * scope 语义：
 *  - scope=1 仅招新优惠 SKU（按 sku.isAnnualPlan 判定）
 *  - scope=2 仅续费优惠 SKU（按 sku.renewalDiscountPolicyId === policy.id 精确匹配）
 *  - type=2 特殊定价不受 scope 限制
 *
 * applyTo 语义：
 *  - "textbook"：所有符合 scope 的课程项中所有期的 textbookPaid 置为 0
 *  - "tuition"：减免仅摊到学费（按季节权重 2:1）
 *  - "all"：先按季节权重摊学费、溢出按教材原价比例摊教材（lessons #133）
 *
 * pricingType 语义：
 *  - type=1/3 固定减免：标准档 value / 优惠档 valueB（valueB=null 表示该档不可用，整条政策跳过）
 *  - type=2 特殊定价：标准档 value / 优惠档 valueB（单季价格×季数=保底价，超出部分=减免）
 */
export async function applyDiscountPolicies(
  calcItems: PriceCalcItem[],
  discountPolicyIds: string[],
  currentPrice: number,
  discountLogs: DiscountLogEntry[],
  customAmounts: Record<string, number> = {},
  ctxInput?: { priceTier?: number; businessType?: "new" | "renew" },
): Promise<{
  currentPrice: number;
  policyEntries: DiscountPolicyCalcEntry[];
}> {
  const ctx = { priceTier: ctxInput?.priceTier ?? 1, businessType: ctxInput?.businessType ?? "new" };
  const policies = await prisma.discountPolicy.findMany({
    where: { id: { in: discountPolicyIds }, status: 1 },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
  });

  const policyEntries: DiscountPolicyCalcEntry[] = [];

  for (const policy of policies) {
    const applyTo = (policy as { applyTo?: string }).applyTo ?? "tuition";

    // 业务类型必须匹配（招新单不能用续费政策、续费单不能用招新政策）
    const policyBizType = (policy as { businessType?: string }).businessType ?? "new";
    if (policyBizType !== ctx.businessType) continue;

    // type=2 特殊定价不受 scope 过滤；type=1/3 按 scope 过滤可用 item
    const eligibleItems = (policy.type === 2)
      ? calcItems.filter((i) => i.skuId !== null)
      : policy.scope === 1
        ? calcItems.filter((i) => i.skuId !== null && i.isAnnualPlan)
        : policy.scope === 2
          ? calcItems.filter((i) => i.skuId !== null && i.renewalDiscountPolicyId === policy.id)
          : calcItems.filter((i) => i.skuId !== null);

    // ===== 分支 1：教材整额减免（如二胎招新优惠教材减免）=====
    if (applyTo === "textbook") {
      let discount = 0;
      for (const item of eligibleItems) {
        for (const p of item.periods) {
          if (p.textbookPaid > 0) {
            discount += p.textbookPaid;
            item.discountPolicyPrice += p.textbookPaid;
            item.payPrice -= p.textbookPaid;
            p.textbookDiscount += p.textbookPaid;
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

    // ===== 分支 2：固定减免 type=1（招新）/ type=3（续费）— 同样的 value/valueB 计算路径 =====
    if (policy.type === 1 || policy.type === 3) {
      const tierValue = ctx.priceTier === 2 ? policy.valueB : policy.value;
      if (tierValue == null) continue; // 优惠档未配置 valueB → 跳过
      const amount = tierValue > 0 ? tierValue : (customAmounts[policy.id] || 0);
      if (amount <= 0) continue;

      const applied = applyAmountAcrossEligibleItems(eligibleItems, amount, applyTo, currentPrice);
      if (applied <= 0) continue;
      recordPolicyApplied(discountLogs, policyEntries, policy, currentPrice, applied);
      currentPrice -= applied;
      continue;
    }

    // ===== 分支 3：特殊定价 type=2（单季价×季数 的保底价）=====
    if (policy.type === 2) {
      const seasonPrice = ctx.priceTier === 2 ? policy.valueB : policy.value;
      if (seasonPrice == null || seasonPrice <= 0) continue;
      // 季数由 buildCourseItems 计算后放入 item.periodCount（按 template.periodHours / 40 求和）
      // 例：30课时1期=1季；160课时1期=4季；4×40课时 rolling=4季；240课时8期=8季
      const calcQuarters = (item: PriceCalcItem) =>
        (item.periodCount || 1) * item.quantity;

      // 按 item 计算 "期望价格" = seasonPrice × quarters（已含 quantity），超出部分为减免
      let totalCourseDiscount = 0;
      for (const item of eligibleItems) {
        const fixedPrice = Math.round(seasonPrice * calcQuarters(item));
        const itemDiscount = Math.max(0, item.payPrice - fixedPrice);
        totalCourseDiscount += itemDiscount;
      }
      const discount = Math.min(totalCourseDiscount, currentPrice);
      if (discount <= 0) continue;

      let appliedTotal = 0;
      let remaining = discount;
      for (const item of eligibleItems) {
        if (remaining <= 0) break;
        const fixedPrice = Math.round(seasonPrice * calcQuarters(item));
        const itemDiscount = Math.min(Math.max(0, item.payPrice - fixedPrice), remaining);
        if (itemDiscount <= 0) continue;

        // 在 item 内部按"先学费、溢出教材"分摊（保持期级 tuition + textbookPaid 与 item.payPrice 一致）
        const itemEntries = item.periods.map((p) => ({
          item,
          period: p,
          weight: SEASON_TUITION_WEIGHT[p.season as SeasonCode] ?? 1,
        }));
        const applied = distributeDiscountAcrossPeriods(itemEntries, itemDiscount, {
          includeTextbook: true,
        });
        appliedTotal += applied;
        remaining -= applied;
      }

      if (appliedTotal <= 0) continue;
      discountLogs.push({
        discountType: 6,
        discountName: policy.name,
        discountId: policy.id,
        beforePrice: currentPrice,
        discountPrice: appliedTotal,
        afterPrice: currentPrice - appliedTotal,
      });
      policyEntries.push({
        policyId: policy.id,
        policyName: policy.name,
        discountAmount: appliedTotal,
      });
      currentPrice -= appliedTotal;
      continue;
    }

  }

  return { currentPrice, policyEntries };
}

/**
 * 收集 eligibleItems 全部期为 entries（含季节权重），按 cap 截断 amount 后摊到学费/教材
 * type=1/3 共用此路径（type=2 因为按 item.payPrice - fixedPrice 算 discount 单独走）
 */
function applyAmountAcrossEligibleItems(
  eligibleItems: PriceCalcItem[],
  amount: number,
  applyTo: string,
  currentPrice: number,
): number {
  const entries: { item: PriceCalcItem; period: PriceCalcPeriod; weight: number }[] = [];
  for (const item of eligibleItems) {
    for (const p of item.periods) {
      const w = SEASON_TUITION_WEIGHT[p.season as SeasonCode] ?? 1;
      entries.push({ item, period: p, weight: w });
    }
  }
  if (entries.length === 0) return 0;
  const includeTextbook = applyTo === "all";
  const tuitionTotal = entries.reduce((s, x) => s + x.period.tuition, 0);
  const textbookTotal = includeTextbook
    ? entries.reduce((s, x) => s + x.period.textbookPaid, 0)
    : 0;
  const cap = Math.min(tuitionTotal + textbookTotal, currentPrice);
  const discount = Math.min(amount, cap);
  if (discount <= 0) return 0;
  return distributeDiscountAcrossPeriods(entries, discount, { includeTextbook });
}

function recordPolicyApplied(
  discountLogs: DiscountLogEntry[],
  policyEntries: DiscountPolicyCalcEntry[],
  policy: { id: string; name: string },
  beforePrice: number,
  applied: number,
) {
  discountLogs.push({
    discountType: 6,
    discountName: policy.name,
    discountId: policy.id,
    beforePrice,
    discountPrice: applied,
    afterPrice: beforePrice - applied,
  });
  policyEntries.push({
    policyId: policy.id,
    policyName: policy.name,
    discountAmount: applied,
  });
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
