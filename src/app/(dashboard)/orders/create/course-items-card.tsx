"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Trash2, Minus, Plus } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { CourseOption, OrderItemRow, OrderPeriodRow } from "./types";
import { OrderItemPeriodsEditor } from "./order-item-periods-editor";

interface CourseItemsCardProps {
  courses: CourseOption[];
  items: OrderItemRow[];
  priceTier: number;
  campusId: string | null;
  onAddItem: (skuId: string) => void;
  onRemoveItem: (skuId: string) => void;
  onUpdateQuantity: (skuId: string, quantity: number) => void;
  onUpdatePeriod: (skuId: string, seqNo: number, patch: Partial<Pick<OrderPeriodRow, "season" | "seasonYear" | "classId">>) => void;
  onUpdateStartPoint?: (skuId: string, patch: { startSeason?: import("./types").SeasonCode; startSeasonYear?: number }) => void;
}

/**
 * 判断 SKU 是否在指定校区销售
 * - 白名单非空 → 必须包含 campusId
 * - 否则按档位检查：tier=1 需 price 非空；tier=2 需 priceB 或 price 非空
 */
function isSkuAvailable(
  sku: CourseOption["skus"][number],
  priceTier: number,
  campusId: string | null,
): boolean {
  const allowList = Array.isArray(sku.availableCampusIds) ? sku.availableCampusIds : null;
  if (allowList && allowList.length > 0) {
    if (!campusId || !allowList.includes(campusId)) return false;
  }
  const effective = priceTier === 2 ? (sku.priceB ?? sku.price) : sku.price;
  return effective != null;
}

// 课程项目选择卡片
export function CourseItemsCard({
  courses,
  items,
  priceTier,
  campusId,
  onAddItem,
  onRemoveItem,
  onUpdateQuantity,
  onUpdatePeriod,
  onUpdateStartPoint,
}: CourseItemsCardProps) {
  // 受控空值：每次选择 SKU 后立即重置，避免 Radix Select 内部记住上次选项
  // 否则用户「选 → 删除 → 再选同一项」时 onValueChange 不会触发
  const [pendingSkuId, setPendingSkuId] = useState("");
  function handleSelectSku(skuId: string) {
    if (!skuId) return;
    onAddItem(skuId);
    // 用 timeout 让 Radix 完成内部状态更新，避免 setValue("") 在 onValueChange 之前被覆盖
    setTimeout(() => setPendingSkuId(""), 0);
  }
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">课程项目</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* 添加课程 */}
        <div className="space-y-2">
          <label className="text-sm font-medium">选择课时规格</label>
          <Select value={pendingSkuId} onValueChange={handleSelectSku}>
            <SelectTrigger><SelectValue placeholder="选择课程规格添加..." /></SelectTrigger>
            <SelectContent>
              {courses.map((course) =>
                course.skus
                  .filter((sku) => isSkuAvailable(sku, priceTier, campusId))
                  .map((sku) => {
                    const effective = priceTier === 2 ? (sku.priceB ?? sku.price) : sku.price;
                    return (
                      <SelectItem key={sku.id} value={sku.id}>
                        {course.name} - {sku.name || `${sku.period}课时包`} ({effective != null ? formatMoney(effective) : "—"})
                      </SelectItem>
                    );
                  })
              )}
            </SelectContent>
          </Select>
        </div>

        <Separator />

        {/* 已选课程列表 */}
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">请选择课程规格</p>
        ) : (
          <div className="space-y-2">
            {items.map((item) => (
              <div key={item.skuId} className="rounded-md bg-muted/50 px-3 py-2">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">{item.courseName}</p>
                    <p className="text-xs text-muted-foreground">{item.skuName} · {item.period}课时 · {item.periods.length}期</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="icon" className="h-6 w-6"
                        onClick={() => onUpdateQuantity(item.skuId, item.quantity - 1)}
                        disabled={item.quantity <= 1}>
                        <Minus className="h-3 w-3" />
                      </Button>
                      <span className="w-6 text-center text-sm">{item.quantity}</span>
                      <Button variant="outline" size="icon" className="h-6 w-6"
                        onClick={() => onUpdateQuantity(item.skuId, item.quantity + 1)}>
                        <Plus className="h-3 w-3" />
                      </Button>
                    </div>
                    <span className="font-medium text-sm">{formatMoney(item.price * item.quantity)}</span>
                    <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive"
                      onClick={() => onRemoveItem(item.skuId)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
                <OrderItemPeriodsEditor item={item} onUpdatePeriod={onUpdatePeriod} onUpdateStartPoint={onUpdateStartPoint} />
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
