import { useState } from "react";
import { toast } from "sonner";
import { deriveSeasonFromDate, pickDefaultSeason, parseAllowedSeasons } from "@/lib/season";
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

  function getEffectivePrice(price: number, priceB: number | null) {
    return priceTier === 2 && priceB != null ? priceB : price;
  }

  /** 按期模板初始化期数组：seasonal SKU 推导默认季节；rolling SKU 不带季节 */
  function buildPeriodsFromTemplates(
    templates: NonNullable<CourseOption["skus"][number]["periodTemplates"]>,
    quantity: number,
    seasonality: string = "seasonal",
  ): OrderPeriodRow[] {
    const isRolling = seasonality === "rolling";
    const today = deriveSeasonFromDate(new Date());
    const rows: OrderPeriodRow[] = [];
    let cursor = today;
    for (let q = 0; q < quantity; q++) {
      for (let idx = 0; idx < templates.length; idx++) {
        const tpl = templates[idx];
        const allowed = parseAllowedSeasons(tpl.allowedSeasons);
        if (isRolling) {
          rows.push({
            seqNo: q * templates.length + idx + 1,
            season: null,
            seasonYear: null,
            classId: null,
            allowedSeasons: allowed,
            periodHours: tpl.periodHours,
            tuition: tpl.tuition,
            textbookGoodsId: tpl.textbookGoodsId,
            textbookPrice: tpl.textbookPrice,
          });
          continue;
        }
        const picked = pickDefaultSeason(allowed, cursor);
        rows.push({
          seqNo: q * templates.length + idx + 1,
          season: picked.season,
          seasonYear: picked.seasonYear,
          classId: null,
          allowedSeasons: allowed,
          periodHours: tpl.periodHours,
          tuition: tpl.tuition,
          textbookGoodsId: tpl.textbookGoodsId,
          textbookPrice: tpl.textbookPrice,
        });
        cursor = advanceSeason(picked);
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
        const periods = buildPeriodsFromTemplates(templates, 1, sku.seasonality);
        const newItem: OrderItemRow = {
          skuId: sku.id, courseId: course.id, courseName: course.name,
          skuName: sku.name || `${sku.period}课时包`,
          price: getEffectivePrice(sku.price, sku.priceB), period: sku.period, quantity: 1,
          seasonality: sku.seasonality,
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
      const periods = buildPeriodsFromTemplates(templates, quantity, sku?.seasonality);
      return { ...i, quantity, periods };
    }));
    onChanged();
  }

  function updatePeriod(skuId: string, seqNo: number, patch: Partial<Pick<OrderPeriodRow, "season" | "seasonYear" | "classId">>) {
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
      setGoodsItems((prev) => [...prev, {
        goodsId: goods.id, name: goods.name, categoryType: goods.categoryType,
        price: getEffectivePrice(goods.price, goods.priceB), quantity: 1,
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
    addItem, removeItem, updateItemQuantity, updatePeriod,
    addGoodsItem, removeGoodsItem, updateGoodsQuantity,
  };
}

/** 将一个 (season, seasonYear) 推进到下一季（春→暑→秋→寒→（下一年）春） */
function advanceSeason(cur: { season: SeasonCode; seasonYear: number }): { season: SeasonCode; seasonYear: number } {
  const order: SeasonCode[] = ["spring", "summer", "autumn", "winter"];
  const idx = order.indexOf(cur.season);
  const nextIdx = (idx + 1) % order.length;
  const year = nextIdx === 0 ? cur.seasonYear + 1 : cur.seasonYear;
  return { season: order[nextIdx], seasonYear: year };
}
