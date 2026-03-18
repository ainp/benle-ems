import { useState } from "react";
import { toast } from "sonner";
import type { CourseOption, GoodsOption, OrderItemRow, GoodsItemRow } from "./types";

export function useOrderItems(
  courses: CourseOption[],
  goodsList: GoodsOption[],
  priceTier: number,
  onChanged: () => void,
) {
  const [items, setItems] = useState<OrderItemRow[]>([]);
  const [goodsItems, setGoodsItems] = useState<GoodsItemRow[]>([]);

  function getEffectivePrice(price: number, priceB: number | null) {
    return priceTier === 2 && priceB != null ? priceB : price;
  }

  function autoUpdateTextbook(newItems: OrderItemRow[]) {
    const totalPeriod = newItems.reduce((sum, i) => sum + i.period * i.quantity, 0);
    const textbookQty = Math.floor(totalPeriod / 40);
    const materialGoods = goodsList.find((g) => g.categoryType === "material");
    if (!materialGoods) return;
    const effectivePrice = getEffectivePrice(materialGoods.price, materialGoods.priceB);
    setGoodsItems((prev) => {
      if (textbookQty > 0) {
        const existing = prev.find((i) => i.goodsId === materialGoods.id);
        if (existing) return prev.map((i) => i.goodsId === materialGoods.id ? { ...i, quantity: textbookQty } : i);
        return [...prev, {
          goodsId: materialGoods.id, name: materialGoods.name,
          categoryType: materialGoods.categoryType, price: effectivePrice, quantity: textbookQty,
        }];
      }
      return prev.filter((i) => i.goodsId !== materialGoods.id);
    });
  }

  function addItem(skuId: string) {
    if (items.some((i) => i.skuId === skuId)) { toast.error("该规格已添加"); return; }
    for (const course of courses) {
      const sku = course.skus.find((s) => s.id === skuId);
      if (sku) {
        const newItem: OrderItemRow = {
          skuId: sku.id, courseName: course.name,
          skuName: sku.name || `${sku.period}课时包`,
          price: getEffectivePrice(sku.price, sku.priceB), period: sku.period, quantity: 1,
        };
        const newItems = [...items, newItem];
        setItems(newItems);
        autoUpdateTextbook(newItems);
        onChanged();
        return;
      }
    }
  }

  function removeItem(skuId: string) {
    const newItems = items.filter((i) => i.skuId !== skuId);
    setItems(newItems);
    autoUpdateTextbook(newItems);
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
    addItem, removeItem, addGoodsItem, removeGoodsItem, updateGoodsQuantity,
  };
}
