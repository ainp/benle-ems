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
import { pickRenewTier } from "./discount-eligibility";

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
 * 应用优惠政策折扣（v2：招新/续费 + 校区档位 + 显式年报标记 + 续费阶梯）
 *
 * v2 关键变化（plan §3）：
 *  - 加 priceTier 参数：type=1/2 按档位取 value/valueB；type=3 按档位 + 阶梯子表选金额
 *  - 加 businessType 参数：政策 businessType ≠ ctx.businessType 整条政策被过滤
 *  - scope=1 年报判定改为 sku.isAnnualPlan === true（替代旧 period >= 160 硬编码）
 *  - 新增 type=3 续费阶梯分支：按本订单总课时（sum item.period）+ priceTier 命中 DiscountPolicyTier
 *
 * applyTo 语义（不变，沿用 v1）：
 *  - "textbook"（如二胎年报）：所有符合 scope 的课程项中所有期的 textbookPaid 置为 0
 *  - "tuition"（默认）：减免仅摊到学费（按季节权重 2:1）
 *  - "all"（自定义金额类政策）：先按季节权重摊学费、溢出按教材原价比例摊教材（lessons #133）
 *
 * pricingType 语义：
 *  - type=1 固定减免：标准档 value / 优惠档 valueB（valueB=null 表示该档不可用，整条政策跳过）
 *  - type=2 特殊定价：标准档 value / 优惠档 valueB（单季价格×季数=保底价，超出部分=减免）
 *  - type=3 续费阶梯：按 (本单课时总数, priceTier) 在 policy.tiers 中查命中档；多档命中取 minHours 最大者
 */
export async function applyDiscountPolicies(
  calcItems: PriceCalcItem[],
  discountPolicyIds: string[],
  currentPrice: number,
  discountLogs: DiscountLogEntry[],
  customAmounts: Record<string, number> = {},
  ctx: { priceTier: number; businessType: "new" | "renew" } = { priceTier: 1, businessType: "new" },
): Promise<{
  currentPrice: number;
  policyEntries: DiscountPolicyCalcEntry[];
}> {
  const policies = await prisma.discountPolicy.findMany({
    where: { id: { in: discountPolicyIds }, status: 1 },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
    include: { tiers: true },
  });

  const policyEntries: DiscountPolicyCalcEntry[] = [];
  // 本订单总课时（仅课程项）— type=3 阶梯命中用
  const totalCourseHours = calcItems
    .filter((i) => i.skuId !== null)
    .reduce((s, i) => s + i.period, 0);

  for (const policy of policies) {
    const applyTo = (policy as { applyTo?: string }).applyTo ?? "tuition";

    // 业务类型必须匹配（招新单不能用续费政策、续费单不能用招新政策）
    const policyBizType = (policy as { businessType?: string }).businessType ?? "new";
    if (policyBizType !== ctx.businessType) continue;

    // 按 scope 过滤可用 item（v2: scope=1 改用 isAnnualPlan 显式标记）
    // 注意：type=2 / type=3 不受 scope=1「仅年报可用」限制
    const eligibleItems = (policy.scope === 1 && policy.type !== 2 && policy.type !== 3)
      ? calcItems.filter((i) => i.skuId !== null && i.isAnnualPlan)
      : calcItems.filter((i) => i.skuId !== null);

    // ===== 分支 1：教材整额减免（如二胎年报）=====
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

    // ===== 分支 2：固定减免 type=1（applyTo=tuition / all）=====
    if (policy.type === 1) {
      // 按校区档位取减免金额（valueB=null 表示该政策在优惠档不可用，整条跳过）
      const policyValueB = (policy as { valueB?: number | null }).valueB ?? null;
      const tierValue = ctx.priceTier === 2
        ? policyValueB
        : policy.value;
      if (tierValue == null) continue; // 优惠档未配置 valueB → 跳过
      const amount = tierValue > 0 ? tierValue : (customAmounts[policy.id] || 0);
      if (amount <= 0) continue;

      // 收集所有符合条件的期 + 季节权重
      const entries: { item: PriceCalcItem; period: PriceCalcPeriod; weight: number }[] = [];
      for (const item of eligibleItems) {
        for (const p of item.periods) {
          const w = SEASON_TUITION_WEIGHT[p.season as SeasonCode] ?? 1;
          entries.push({ item, period: p, weight: w });
        }
      }
      if (entries.length === 0) continue;

      const includeTextbook = applyTo === "all";
      const tuitionTotal = entries.reduce((s, x) => s + x.period.tuition, 0);
      const textbookTotal = includeTextbook
        ? entries.reduce((s, x) => s + x.period.textbookPaid, 0)
        : 0;
      const cap = Math.min(tuitionTotal + textbookTotal, currentPrice);
      const discount = Math.min(amount, cap);
      if (discount <= 0) continue;

      const applied = distributeDiscountAcrossPeriods(entries, discount, { includeTextbook });

      discountLogs.push({
        discountType: 6,
        discountName: policy.name,
        discountId: policy.id,
        beforePrice: currentPrice,
        discountPrice: applied,
        afterPrice: currentPrice - applied,
      });
      policyEntries.push({
        policyId: policy.id,
        policyName: policy.name,
        discountAmount: applied,
      });
      currentPrice -= applied;
      continue;
    }

    // ===== 分支 3：特殊定价 type=2（单季价×季数 的保底价）=====
    if (policy.type === 2) {
      // 按校区档位取单季价（valueB=null 表示该政策在优惠档不可用，整条跳过）
      const policyValueB = (policy as { valueB?: number | null }).valueB ?? null;
      const seasonPrice = ctx.priceTier === 2 ? policyValueB : policy.value;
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

    // ===== 分支 4：续费阶梯 type=3（按本订单总课时 × priceTier 命中 tiers 子表）=====
    if (policy.type === 3) {
      const tiers = (policy as { tiers?: { priceTier: number; minHours: number; maxHours: number | null; value: number }[] }).tiers ?? [];
      const tier = pickRenewTier(tiers, totalCourseHours, ctx.priceTier);
      if (tier == null || tier.value <= 0) continue;

      // 续费阶梯减免按 applyTo 复用 type=1 的分摊路径（all=学费+教材；tuition=仅学费；textbook 不适用）
      const entries: { item: PriceCalcItem; period: PriceCalcPeriod; weight: number }[] = [];
      for (const item of eligibleItems) {
        for (const p of item.periods) {
          const w = SEASON_TUITION_WEIGHT[p.season as SeasonCode] ?? 1;
          entries.push({ item, period: p, weight: w });
        }
      }
      if (entries.length === 0) continue;

      const includeTextbook = applyTo === "all";
      const tuitionTotal = entries.reduce((s, x) => s + x.period.tuition, 0);
      const textbookTotal = includeTextbook
        ? entries.reduce((s, x) => s + x.period.textbookPaid, 0)
        : 0;
      const cap = Math.min(tuitionTotal + textbookTotal, currentPrice);
      const discount = Math.min(tier.value, cap);
      if (discount <= 0) continue;

      const applied = distributeDiscountAcrossPeriods(entries, discount, { includeTextbook });
      discountLogs.push({
        discountType: 6,
        discountName: policy.name,
        discountId: policy.id,
        beforePrice: currentPrice,
        discountPrice: applied,
        afterPrice: currentPrice - applied,
      });
      policyEntries.push({
        policyId: policy.id,
        policyName: policy.name,
        discountAmount: applied,
      });
      currentPrice -= applied;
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
