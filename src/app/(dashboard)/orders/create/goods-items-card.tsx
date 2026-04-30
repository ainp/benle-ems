"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Trash2 } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { GoodsOption, GoodsItemRow, goodsCategoryTypeLabels } from "./types";

interface GoodsItemsCardProps {
  goodsList: GoodsOption[];
  goodsItems: GoodsItemRow[];
  priceTier: number;
  onAddGoodsItem: (goodsId: string) => void;
  onRemoveGoodsItem: (goodsId: string) => void;
  onUpdateGoodsQuantity: (goodsId: string, quantity: number) => void;
}

// 其他商品选择卡片
export function GoodsItemsCard({
  goodsList,
  goodsItems,
  priceTier,
  onAddGoodsItem,
  onRemoveGoodsItem,
  onUpdateGoodsQuantity,
}: GoodsItemsCardProps) {
  if (goodsList.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">其他商品</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <label className="text-sm font-medium">选择商品</label>
          <Select onValueChange={onAddGoodsItem}>
            <SelectTrigger><SelectValue placeholder="选择商品添加..." /></SelectTrigger>
            <SelectContent>
              {goodsList.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.name} ({goodsCategoryTypeLabels[g.categoryType]}) — {formatMoney(priceTier === 2 && g.priceB != null ? g.priceB : g.price)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Separator />

        {goodsItems.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">未添加商品</p>
        ) : (
          <div className="space-y-2">
            {goodsItems.map((item) => (
              <div key={item.goodsId} className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2">
                <div>
                  <p className="text-sm font-medium">
                    {item.name}
                    {item.auto && <Badge variant="secondary" className="ml-2 text-[10px]">自动</Badge>}
                  </p>
                  <Badge variant="outline" className="text-xs">{goodsCategoryTypeLabels[item.categoryType]}</Badge>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="icon" className="h-6 w-6"
                      onClick={() => onUpdateGoodsQuantity(item.goodsId, item.quantity - 1)}
                      disabled={item.auto || item.quantity <= 1}>-</Button>
                    <span className="w-6 text-center text-sm">{item.quantity}</span>
                    <Button variant="outline" size="icon" className="h-6 w-6"
                      disabled={item.auto}
                      onClick={() => onUpdateGoodsQuantity(item.goodsId, item.quantity + 1)}>+</Button>
                  </div>
                  <span className="font-medium text-sm w-20 text-right">{formatMoney(item.price * item.quantity)}</span>
                  <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive"
                    disabled={item.auto}
                    onClick={() => onRemoveGoodsItem(item.goodsId)}>
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
