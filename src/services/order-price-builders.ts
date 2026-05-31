// 价格计算引擎 - 构建计算项 + 组合优惠
// 内部辅助模块，由 order-price.service.ts 调用

import { prisma } from "@/lib/prisma";
import type { PriceCalcItem, PriceCalcPeriod, DiscountLogEntry } from "./order-price.service";
import type { SeasonCode } from "@/lib/season";
import {
  buildSeasonToTuitionMap,
  buildSeasonToTextbookPriceMap,
  buildSeasonToTextbookGoodsIdMap,
  type PeriodTemplateLike,
} from "@/lib/sku-cycle";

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
  priceTier: number,
  campusId?: string,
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
    const skuLabel = sku.name ?? `${sku.period}课时包`;
    // 0) 上下架校验（后端防御：防绕过前端选课列表直接提交已下架/回收的 skuId）
    if (sku.status !== 1) throw new Error(`规格「${skuLabel}」已下架，无法下单`);
    // 1) 可售校区白名单校验
    const allowList = Array.isArray(sku.availableCampusIds)
      ? (sku.availableCampusIds as string[])
      : [];
    if (allowList.length > 0 && campusId && !allowList.includes(campusId)) {
      throw new Error(`规格「${skuLabel}」未在当前校区开放销售（不在可售校区白名单内）`);
    }
    // 2) 按校区档位选 SKU 单价；选到 null 表示该档不卖
    let unitPrice: number | null;
    if (priceTier === 2) {
      // 优惠档：优先 priceB，未配置时 fallback price
      unitPrice = sku.priceB ?? sku.price;
    } else {
      // 标准档：必须有 price（不能 fallback 到优惠档）
      unitPrice = sku.price;
    }
    if (unitPrice == null) {
      const tierLabel = priceTier === 2 ? "优惠档" : "标准档";
      throw new Error(`规格「${skuLabel}」未配置${tierLabel}价格，不能在当前校区销售`);
    }
    const originalPrice = unitPrice * item.quantity;

    // 展开期明细（只支持 quantity=1 的场景；>1 时按 quantity 份依次展开）
    const periods: PriceCalcPeriod[] = [];
    const templates = sku.periodTemplates;
    if (templates.length > 0) {
      const inputPeriods = item.periods ?? [];
      const tplLike: PeriodTemplateLike[] = templates.map((t) => ({
        seqNo: t.seqNo,
        allowedSeasons: t.allowedSeasons,
        periodHours: t.periodHours,
        tuition: t.tuition,
        tuitionB: t.tuitionB,
        textbookGoodsId: t.textbookGoodsId,
        textbookPrice: t.textbookPrice,
        textbookPriceB: t.textbookPriceB,
      }));

      if (sku.seasonality === "rolling") {
        // ===== rolling SKU：合并为单一 period（业界标准：1 笔购买 = 1 个课时池）=====
        // 期数无业务意义，按 quantity × 总课时 / 总学费 / 总教材金额 累加
        if (inputPeriods.length !== 1) {
          throw new Error(
            `Rolling SKU「${sku.name ?? sku.id}」应只提交 1 条 period 明细（汇总），实际收到 ${inputPeriods.length} 条`,
          );
        }
        const p = inputPeriods[0];
        // 单期模板的 tuition 累加 × quantity
        let tplTotalTuition = 0;
        let tplTotalTextbook = 0;
        for (const tpl of templates) {
          const tierT = priceTier === 2 ? (tpl.tuitionB ?? tpl.tuition) : tpl.tuition;
          if (tierT == null) {
            const tierLabel = priceTier === 2 ? "优惠档" : "标准档";
            throw new Error(`规格「${skuLabel}」未配置${tierLabel}学费`);
          }
          const tierTb = priceTier === 2 ? (tpl.textbookPriceB ?? tpl.textbookPrice ?? 0) : (tpl.textbookPrice ?? 0);
          tplTotalTuition += tierT;
          tplTotalTextbook += tierTb;
        }
        const totalTuition = tplTotalTuition * item.quantity;
        const totalTextbook = tplTotalTextbook * item.quantity;
        const totalPeriodHours = templates.reduce((s, t) => s + t.periodHours, 0) * item.quantity;
        periods.push({
          seqNo: 1,
          season: null,
          seasonYear: null,
          periodHours: totalPeriodHours,
          tuitionOriginal: totalTuition,
          tuitionDiscount: 0,
          tuition: totalTuition,
          textbookGoodsId: templates[0]?.textbookGoodsId ?? null,
          textbookOriginalPrice: totalTextbook,
          textbookDiscount: 0,
          textbookPaid: totalTextbook,
          classId: p?.classId ?? null,
        });
      } else {
        // ===== seasonal SKU：原 N 期展开（quantity × templates.length 条）=====
        const expectedCount = templates.length * item.quantity;
        if (inputPeriods.length !== expectedCount) {
          throw new Error(
            `SKU「${sku.name ?? sku.id}」需要 ${expectedCount} 条 period 明细（期数 ${templates.length} × 数量 ${item.quantity}），实际收到 ${inputPeriods.length} 条`,
          );
        }
        const seasonTuition = buildSeasonToTuitionMap(tplLike, priceTier);
        const seasonTextbookPrice = buildSeasonToTextbookPriceMap(tplLike, priceTier);
        const seasonTextbookGoodsId = buildSeasonToTextbookGoodsIdMap(tplLike);

        for (let q = 0; q < item.quantity; q++) {
          for (let t = 0; t < templates.length; t++) {
            const tpl = templates[t];
            const seqNo = q * templates.length + t + 1;
            const p = inputPeriods[q * templates.length + t];
            if (!p || p.seqNo !== seqNo) {
              throw new Error(`期序号错位：第 ${seqNo} 期的期明细缺失或序号不匹配`);
            }

            if (!p.season || p.seasonYear == null) {
              throw new Error(`第 ${seqNo} 期缺少 season/seasonYear（seasonal SKU 必填）`);
            }
            if (!seasonTuition.has(p.season as SeasonCode)) {
              throw new Error(
                `第 ${seqNo} 期季节 ${p.season} 不在 SKU 涉及季节内（${Array.from(seasonTuition.keys()).join(",")}）`,
              );
            }
            const tierTuition = seasonTuition.get(p.season as SeasonCode) ?? null;
            const tierTextbookPrice = seasonTextbookPrice.get(p.season as SeasonCode) ?? 0;
            const tierTextbookGoodsId = seasonTextbookGoodsId.get(p.season as SeasonCode) ?? null;

            if (tierTuition == null) {
              const tierLabel = priceTier === 2 ? "优惠档" : "标准档";
              throw new Error(`规格「${skuLabel}」第 ${seqNo} 期未配置${tierLabel}学费`);
            }

            periods.push({
              seqNo,
              season: p.season ?? null,
              seasonYear: p.seasonYear ?? null,
              periodHours: tpl.periodHours,
              tuitionOriginal: tierTuition,
              tuitionDiscount: 0,
              tuition: tierTuition,
              textbookGoodsId: tierTextbookGoodsId,
              textbookOriginalPrice: tierTextbookPrice,
              textbookDiscount: 0,
              textbookPaid: tierTextbookPrice,
              classId: p.classId ?? null,
            });
          }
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
      // 季数：用于"按季计价"的特殊定价（如员工子女 ¥800/季）
      // 业务定义：40 课时 = 1 季（不足 40 按 1 季计）
      // - 0 个 template：按 SKU 总课时 / 40 推
      // - 多 template：每个 template 按自身 periodHours / 40 算季再求和（兼容 1 期 160 / 4 期 40 两种配置）
      periodCount: templates.length === 0
        ? Math.max(1, Math.round(sku.period / 40))
        : templates.reduce((s, t) => s + Math.max(1, Math.round(t.periodHours / 40)), 0),
      isAnnualPlan: sku.isAnnualPlan,
      renewalDiscountPolicyId: sku.renewalDiscountPolicyId,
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
      periodCount: 1,
      isAnnualPlan: false,
      renewalDiscountPolicyId: null,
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
