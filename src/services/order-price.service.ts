// 价格计算引擎 - 类型定义 + 主函数
// 各折扣步骤的实现在 order-price-helpers.ts

import { prisma } from "@/lib/prisma";
import { collectAutoRenewalPolicyIds } from "@/lib/discount";
import type { PriceCalcInput } from "@/schemas/order";
import { assertCampusOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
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

/** 订单项-期 计算结果（按期维度）*/
export interface PriceCalcPeriod {
  seqNo: number;
  /** rolling SKU 时为 null */
  season: string | null;
  /** rolling SKU 时为 null */
  seasonYear: number | null;
  periodHours: number;
  tuitionOriginal: number;  // 该期学费原价（来自 SKU 期模板）
  tuitionDiscount: number;  // 该期学费减免（政策分摊）
  tuition: number;          // 该期实付学费 = tuitionOriginal - tuitionDiscount
  textbookGoodsId: string | null;
  textbookOriginalPrice: number;  // 期模板中定义的教材金额（0=免）
  textbookDiscount: number;       // 该期教材减免（applyTo=all 时溢出摊到教材）— 仅运行时审计字段，不持久化
  textbookPaid: number;           // 实际支付教材金额 = textbookOriginalPrice - textbookDiscount（applyTo=textbook 会整额清零）
  classId: string | null;
}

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
  /**
   * SKU 期模板数量（不含 quantity）。
   * 用于"按季数比例计算"的特殊定价（如员工子女 ¥800/季）：quarters = periodCount × quantity。
   * 商品项 / rolling 已合并 / 无期模板项 = 1。
   */
  periodCount: number;
  /**
   * SKU 是否招新优惠 SKU（CourseSku.isAnnualPlan）。
   * 决定 scope=1 类政策（如总经理优惠/教师子女/大客户优惠）能否享受。
   * 商品项 / 非课程项 = false。
   */
  isAnnualPlan: boolean;
  /**
   * SKU 绑定的续费政策档位 ID（CourseSku.renewalDiscountPolicyId）。
   * 续费业务订单的价格引擎按 (i.renewalDiscountPolicyId === policy.id) 精确匹配 scope=2 政策。
   * 商品项 / 非课程项 / 未绑定续费档位的 SKU = null。
   */
  renewalDiscountPolicyId: string | null;
  /** 期明细：课程项带期模板时生成；商品项为空数组 */
  periods: PriceCalcPeriod[];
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
  input: PriceCalcInput,
  orgScope: OrgScopeInput,
): Promise<PriceCalcResult> {
  const {
    items: inputItems,
    goodsItems: inputGoodsItems = [],
    studentId,
    campusId,
  } = input;

  // 入口防御：试算也走 input.campusId（含校区档位/教材定价），必须挡跨 org 探测
  await assertCampusOrgAccess(orgScope, campusId);

  const discountLogs: DiscountLogEntry[] = [];

  // 查询校区定价档位
  const campus = await prisma.campus.findUnique({
    where: { id: campusId },
    select: { priceTier: true },
  });
  const priceTier = campus?.priceTier ?? 1;

  // 构建计算项
  const courseItems = await buildCourseItems(inputItems, priceTier, campusId);
  const goodsCalcItems = await buildGoodsItems(inputGoodsItems, priceTier);
  const calcItems = [...courseItems, ...goodsCalcItems];

  const totalPrice = calcItems.reduce((s, i) => s + i.originalPrice, 0);
  let currentPrice = totalPrice;

  // 0. 优惠政策（新版，与旧版组合/券/码互斥：新订单用政策，旧订单用组合/券/码）
  // 续费业务订单自动追加 items 绑定的续费政策（一 SKU 一档，销售不可手改）
  let policyEntries: DiscountPolicyCalcEntry[] = [];
  const businessType = input.businessType ?? "new";
  const manualPolicyIds = input.discountPolicyIds ?? [];
  const autoRenewalPolicyIds = businessType === "renew"
    ? collectAutoRenewalPolicyIds(calcItems)
    : [];
  const discountPolicyIds = Array.from(new Set([...manualPolicyIds, ...autoRenewalPolicyIds]));
  if (discountPolicyIds.length > 0) {
    const customAmounts = input.discountPolicyAmounts ?? {};
    const result = await applyDiscountPolicies(
      calcItems,
      discountPolicyIds,
      currentPrice,
      discountLogs,
      customAmounts,
      { priceTier, businessType },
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
