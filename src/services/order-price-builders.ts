// 价格计算引擎 - 构建计算项 + 组合优惠
// 内部辅助模块，由 order-price.service.ts 调用

import { prisma } from "@/lib/prisma";
import type { PriceCalcItem, PriceCalcPeriod, DiscountLogEntry } from "./order-price.service";
import { parseAllowedSeasons } from "@/lib/season";

// ========== 构建计算项 ==========

interface OrderItemInputWithPeriods {
  skuId: string;
  quantity: number;
  /** rolling SKU 时 season / seasonYear 为 null */
  periods?: { seqNo: number; season?: string | null; seasonYear?: number | null; classId?: string | null }[];
}

/** 根据校区定价档位构建课程项 */
export async function buildCourseItems(
  inputItems: OrderItemInputWithPeriods[],
  priceTier: number
): Promise<PriceCalcItem[]> {
  if (inputItems.length === 0) return [];

  const skuIds = inputItems.map((i) => i.skuId);
  const skus = await prisma.courseSku.findMany({
    where: { id: { in: skuIds } },
    include: {
      course: { select: { id: true, name: true, seasonTag: true } },
      periodTemplates: { orderBy: { seqNo: "asc" } },
    },
  });
  const skuMap = new Map(skus.map((s) => [s.id, s]));

  return inputItems.map((item) => {
    const sku = skuMap.get(item.skuId);
    if (!sku) throw new Error(`课时规格 ${item.skuId} 不存在`);
    const unitPrice =
      priceTier === 2 && sku.priceB != null ? sku.priceB : sku.price;
    const originalPrice = unitPrice * item.quantity;

    // 展开期明细（只支持 quantity=1 的场景；>1 时按 quantity 份依次展开）
    const periods: PriceCalcPeriod[] = [];
    const templates = sku.periodTemplates;
    if (templates.length > 0) {
      const inputPeriods = item.periods ?? [];
      // 需要：quantity × templates.length 条 period 输入
      const expectedCount = templates.length * item.quantity;
      if (inputPeriods.length !== expectedCount) {
        throw new Error(
          `SKU「${sku.name ?? sku.id}」需要 ${expectedCount} 条 period 明细（期数 ${templates.length} × 数量 ${item.quantity}），实际收到 ${inputPeriods.length} 条`,
        );
      }
      for (let q = 0; q < item.quantity; q++) {
        for (let t = 0; t < templates.length; t++) {
          const tpl = templates[t];
          const seqNo = q * templates.length + t + 1;
          const p = inputPeriods[q * templates.length + t];
          if (!p || p.seqNo !== seqNo) {
            throw new Error(`期序号错位：第 ${seqNo} 期的期明细缺失或序号不匹配`);
          }
          // P5 双 SKU：rolling SKU 的期次不需要季节，跳过校验
          if (sku.seasonality === "seasonal") {
            if (!p.season || p.seasonYear == null) {
              throw new Error(`第 ${seqNo} 期缺少 season/seasonYear（seasonal SKU 必填）`);
            }
            const allowed = parseAllowedSeasons(tpl.allowedSeasons);
            if (!allowed.includes(p.season as "spring" | "summer" | "autumn" | "winter")) {
              throw new Error(
                `第 ${seqNo} 期季节 ${p.season} 不在允许集合 [${allowed.join(",")}] 内`,
              );
            }
          }
          periods.push({
            seqNo,
            season: sku.seasonality === "rolling" ? null : (p.season ?? null),
            seasonYear: sku.seasonality === "rolling" ? null : (p.seasonYear ?? null),
            periodHours: tpl.periodHours,
            tuitionOriginal: tpl.tuition,
            tuitionDiscount: 0,
            tuition: tpl.tuition,
            textbookGoodsId: tpl.textbookGoodsId,
            textbookOriginalPrice: tpl.textbookPrice,
            textbookPaid: tpl.textbookPrice,
            classId: p.classId ?? null,
          });
        }
      }
    }

    // originalPrice = sum(每期学费 + 教材原价)（使用期模板时）；否则沿用 SKU 单价
    const periodBasedOriginal = templates.length > 0
      ? periods.reduce((s, p) => s + p.tuitionOriginal + p.textbookOriginalPrice, 0)
      : originalPrice;

    return {
      skuId: sku.id,
      courseId: sku.course.id,
      goodsId: null,
      courseName: sku.course.name,
      skuName: sku.name,
      period: sku.period * item.quantity,
      quantity: item.quantity,
      seasonTag: sku.course.seasonTag,
      originalPrice: periodBasedOriginal,
      combinationPrice: 0,
      couponPrice: 0,
      promotionCodePrice: 0,
      discountPolicyPrice: 0,
      adjustPrice: 0,
      payPrice: periodBasedOriginal,
      periods,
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
      periods: [],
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
