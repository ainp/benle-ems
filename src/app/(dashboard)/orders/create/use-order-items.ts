import { useState } from "react";
import { toast } from "sonner";
import { deriveSeasonFromDate, parseAllowedSeasons } from "@/lib/season";
import { getOrderedSeasons, inferPeriodsFromStart, type PeriodTemplateLike } from "@/lib/sku-cycle";
import type { CourseOption, GoodsOption, OrderItemRow, OrderPeriodRow, GoodsItemRow, SeasonCode } from "./types";

export function useOrderItems(
  courses: CourseOption[],
  goodsList: GoodsOption[],
  priceTier: number,
  onChanged: () => void,
  initialItems?: OrderItemRow[],
  initialGoodsItems?: GoodsItemRow[],
) {
  const [items, setItems] = useState<OrderItemRow[]>(initialItems ?? []);
  const [goodsItems, setGoodsItems] = useState<GoodsItemRow[]>(initialGoodsItems ?? []);

  /**
   * 按校区档位选 SKU 单价
   * - 优惠档（priceTier=2）：优先 priceB，未配置时 fallback price（兼容旧数据）
   * - 标准档（priceTier=1）：直接 price
   * - 选到 null 表示该 SKU 不在当前档位销售，返回 null（调用方据此拒绝添加）
   */
  function getEffectivePrice(price: number | null, priceB: number | null): number | null {
    if (priceTier === 2) {
      return priceB ?? price;
    }
    return price;
  }
  function getEffectiveTuition(tuition: number | null, tuitionB: number | null | undefined): number | null {
    if (priceTier === 2) {
      return (tuitionB ?? null) ?? tuition;
    }
    return tuition;
  }
  function getEffectiveTextbookPrice(price: number | null, priceB: number | null | undefined): number {
    if (priceTier === 2) {
      return ((priceB ?? null) ?? price) ?? 0;
    }
    return price ?? 0;
  }

  /**
   * 推导多期 seasonal SKU 的默认起点。
   * 默认季节 = SKU **第 1 期模板** 的 allowedSeasons 中，按全局 春→暑→秋→寒 顺序排序后的首位。
   * 这样 90课时(秋+寒+春) 默认起点 = 秋（第 1 期模板的允许季节），而不是按全局顺序最前的春。
   * 默认学年 = 当前学年。
   * 单期 SKU / rolling SKU 不需要起点。
   */
  function deriveDefaultStartPoint(
    templates: NonNullable<CourseOption["skus"][number]["periodTemplates"]>,
  ): { startSeason: SeasonCode; startYear: number } | null {
    const ordered = getOrderedSeasons(templates);
    if (ordered.length < 2) return null;
    const today = deriveSeasonFromDate(new Date());
    // 取第 1 期模板的允许季节，按全局顺序选首位；找不到 fallback ordered[0]
    const firstTplSeasons = parseAllowedSeasons(templates[0].allowedSeasons);
    const defaultSeason: SeasonCode =
      ordered.find((s) => firstTplSeasons.includes(s)) ?? ordered[0];
    return { startSeason: defaultSeason, startYear: today.seasonYear };
  }

  /**
   * 按期模板生成期数组：
   * - rolling SKU：不带季节，每期 tuition 按 tpl.tuition（按 priceTier 选档）
   * - 单期 seasonal SKU：取唯一允许季节 + 当前学年
   * - 多期 seasonal SKU：基于起点（startSeason + startYear）通过 sku-cycle 推理
   */
  function buildPeriodsFromTemplates(
    templates: NonNullable<CourseOption["skus"][number]["periodTemplates"]>,
    quantity: number,
    seasonality: string = "seasonal",
    startSeason?: SeasonCode | null,
    startYear?: number | null,
  ): OrderPeriodRow[] {
    const isRolling = seasonality === "rolling";
    const rows: OrderPeriodRow[] = [];

    // rolling：合并为单一 period（业界标准：1 笔购买 = 1 个课时池）
    if (isRolling) {
      let tplTotalTuition = 0;
      let tplTotalTextbook = 0;
      let tplTotalHours = 0;
      for (const tpl of templates) {
        tplTotalTuition += getEffectiveTuition(tpl.tuition, tpl.tuitionB) ?? 0;
        tplTotalTextbook += getEffectiveTextbookPrice(tpl.textbookPrice, tpl.textbookPriceB);
        tplTotalHours += tpl.periodHours;
      }
      rows.push({
        seqNo: 1,
        season: null,
        seasonYear: null,
        classId: null,
        allowedSeasons: [],
        periodHours: tplTotalHours * quantity,
        tuition: tplTotalTuition * quantity,
        textbookGoodsId: templates[0]?.textbookGoodsId ?? null,
        textbookPrice: tplTotalTextbook * quantity,
      });
      return rows;
    }

    // seasonal：用 sku-cycle.inferPeriodsFromStart 基于起点推理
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
    const ordered = getOrderedSeasons(tplLike);
    const today = deriveSeasonFromDate(new Date());
    // fallback：传入 startSeason 优先；否则用第 1 期模板的允许季节首位（默认起点逻辑）
    const firstTplSeasons = parseAllowedSeasons(templates[0].allowedSeasons);
    const fallbackSeason =
      ordered.find((s) => firstTplSeasons.includes(s)) ?? ordered[0] ?? "spring";
    const effectiveStartSeason: SeasonCode =
      startSeason && ordered.includes(startSeason) ? startSeason : fallbackSeason;
    const effectiveStartYear = startYear ?? today.seasonYear;

    for (let q = 0; q < quantity; q++) {
      const inferred = inferPeriodsFromStart(tplLike, effectiveStartSeason, effectiveStartYear, priceTier);
      for (const p of inferred) {
        const allowed = parseAllowedSeasons(templates[p.seqNo - 1].allowedSeasons);
        rows.push({
          seqNo: q * templates.length + p.seqNo,
          season: p.season,
          seasonYear: p.seasonYear,
          classId: null,
          allowedSeasons: allowed,
          periodHours: p.periodHours,
          tuition: p.tuition ?? 0,
          textbookGoodsId: p.textbookGoodsId,
          textbookPrice: p.textbookPrice ?? 0,
        });
      }
    }
    return rows;
  }

  function addItem(skuId: string) {
    if (items.some((i) => i.skuId === skuId)) { toast.error("该规格已添加"); return; }
    for (const course of courses) {
      const sku = course.skus.find((s) => s.id === skuId);
      if (sku) {
        const templates = sku.periodTemplates ?? [];
        if (templates.length === 0) {
          toast.error(`SKU「${sku.name ?? ""}」未配置期模板，无法下单`);
          return;
        }
        const effectivePrice = getEffectivePrice(sku.price, sku.priceB);
        if (effectivePrice == null) {
          const tierLabel = priceTier === 2 ? "优惠档" : "标准档";
          toast.error(`SKU「${sku.name ?? `${sku.period}课时包`}」未配置${tierLabel}价格，不在当前校区销售`);
          return;
        }
        const startPoint = sku.seasonality === "rolling" ? null : deriveDefaultStartPoint(templates);
        const periods = buildPeriodsFromTemplates(
          templates, 1, sku.seasonality,
          startPoint?.startSeason, startPoint?.startYear,
        );
        const newItem: OrderItemRow = {
          skuId: sku.id, courseId: course.id, courseName: course.name,
          skuName: sku.name || `${sku.period}课时包`,
          price: effectivePrice, period: sku.period, quantity: 1,
          isAnnualPlan: sku.isAnnualPlan ?? false,
          renewalDiscountPolicyId: sku.renewalDiscountPolicyId ?? null,
          seasonality: sku.seasonality,
          startSeason: startPoint?.startSeason ?? null,
          startSeasonYear: startPoint?.startYear ?? null,
          periods,
        };
        setItems([...items, newItem]);
        onChanged();
        return;
      }
    }
  }

  function removeItem(skuId: string) {
    setItems(items.filter((i) => i.skuId !== skuId));
    onChanged();
  }

  function updateItemQuantity(skuId: string, quantity: number) {
    if (quantity < 1) return;
    // quantity 改变时需要重新生成 periods（期数 = quantity × templates.length）
    setItems(items.map((i) => {
      if (i.skuId !== skuId) return i;
      const course = courses.find((c) => c.id === i.courseId);
      const sku = course?.skus.find((s) => s.id === skuId);
      const templates = sku?.periodTemplates ?? [];
      if (templates.length === 0) return { ...i, quantity };
      const periods = buildPeriodsFromTemplates(
        templates, quantity, sku?.seasonality,
        i.startSeason, i.startSeasonYear,
      );
      return { ...i, quantity, periods };
    }));
    onChanged();
  }

  /**
   * 多期 seasonal SKU：用户改变起点（季节 / 学年）时，重新生成所有期。
   * 期里的 classId 会被重置（因为换了季节 / 学年，旧班级映射失效）。
   */
  function updateItemStartPoint(skuId: string, patch: { startSeason?: SeasonCode; startSeasonYear?: number }) {
    setItems(items.map((i) => {
      if (i.skuId !== skuId) return i;
      const course = courses.find((c) => c.id === i.courseId);
      const sku = course?.skus.find((s) => s.id === skuId);
      const templates = sku?.periodTemplates ?? [];
      const nextStartSeason = patch.startSeason ?? i.startSeason ?? null;
      const nextStartYear = patch.startSeasonYear ?? i.startSeasonYear ?? null;
      const periods = buildPeriodsFromTemplates(
        templates, i.quantity, sku?.seasonality,
        nextStartSeason, nextStartYear,
      );
      return { ...i, startSeason: nextStartSeason, startSeasonYear: nextStartYear, periods };
    }));
    onChanged();
  }

  function updatePeriod(skuId: string, seqNo: number, patch: Partial<Pick<OrderPeriodRow, "season" | "seasonYear">>) {
    setItems(items.map((i) => {
      if (i.skuId !== skuId) return i;
      return {
        ...i,
        periods: i.periods.map((p) => p.seqNo === seqNo ? { ...p, ...patch } : p),
      };
    }));
    onChanged();
  }

  function addGoodsItem(goodsId: string) {
    if (goodsItems.some((i) => i.goodsId === goodsId)) { toast.error("该商品已添加"); return; }
    const goods = goodsList.find((g) => g.id === goodsId);
    if (goods) {
      // 商品 price 仍是必填非空（只有 SKU 改了 nullable），fallback 回 goods.price 即可
      const goodsPrice = getEffectivePrice(goods.price, goods.priceB) ?? goods.price ?? 0;
      setGoodsItems((prev) => [...prev, {
        goodsId: goods.id, name: goods.name, categoryType: goods.categoryType,
        price: goodsPrice, quantity: 1,
      }]);
      onChanged();
    }
  }

  function removeGoodsItem(goodsId: string) {
    setGoodsItems((prev) => prev.filter((i) => i.goodsId !== goodsId));
    onChanged();
  }

  function updateGoodsQuantity(goodsId: string, quantity: number) {
    if (quantity < 1) return;
    setGoodsItems((prev) => prev.map((i) => i.goodsId === goodsId ? { ...i, quantity } : i));
    onChanged();
  }

  function resetItems() { setItems([]); setGoodsItems([]); }

  const hasItems = items.length > 0 || goodsItems.length > 0;
  const rawTotal = items.reduce((s, i) => s + i.price * i.quantity, 0)
    + goodsItems.reduce((s, i) => s + i.price * i.quantity, 0);

  return {
    items, goodsItems, hasItems, rawTotal, resetItems,
    setItems, setGoodsItems,
    addItem, removeItem, updateItemQuantity, updatePeriod, updateItemStartPoint,
    addGoodsItem, removeGoodsItem, updateGoodsQuantity,
  };
}
