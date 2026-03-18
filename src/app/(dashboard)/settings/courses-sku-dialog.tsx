"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { formatMoney } from "@/lib/money";
import type { CourseRow } from "./settings-types";

interface Props {
  course: CourseRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSkuChange: () => void;
}

export function CoursesSkuDialog({ course, open, onOpenChange, onSkuChange }: Props) {
  const [skuFormName, setSkuFormName] = useState("");
  const [skuFormPrice, setSkuFormPrice] = useState("");
  const [skuFormPriceB, setSkuFormPriceB] = useState("");
  const [skuFormPeriod, setSkuFormPeriod] = useState("");
  const { mutate } = useMutation();

  async function handleAddSku() {
    if (!course || !skuFormPrice || !skuFormPeriod) {
      toast.error("请填写价格和课时数"); return;
    }
    const result = await mutate(`/api/courses/${course.id}/skus`, "POST", {
      name: skuFormName.trim() || undefined,
      price: Math.round(Number(skuFormPrice) * 100),
      priceB: skuFormPriceB ? Math.round(Number(skuFormPriceB) * 100) : undefined,
      period: Number(skuFormPeriod),
    });
    if (result) {
      toast.success("规格添加成功");
      setSkuFormName(""); setSkuFormPrice(""); setSkuFormPriceB(""); setSkuFormPeriod("");
      onSkuChange();
    } else {
      toast.error("添加失败");
    }
  }

  async function handleDeleteSku(skuId: string) {
    const result = await mutate(`/api/skus/${skuId}`, "DELETE");
    if (result) { toast.success("规格已删除"); onSkuChange(); }
    else toast.error("删除失败，可能有订单关联");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>管理课时规格 — {course?.name}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          {course && course.skus.length > 0 && (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>规格名</TableHead>
                    <TableHead>标准价</TableHead>
                    <TableHead>优惠价</TableHead>
                    <TableHead>课时</TableHead>
                    <TableHead>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {course.skus.map((sku) => (
                    <TableRow key={sku.id}>
                      <TableCell>{sku.name || `${sku.period}课时包`}</TableCell>
                      <TableCell>{formatMoney(sku.price)}</TableCell>
                      <TableCell>{sku.priceB != null ? formatMoney(sku.priceB) : "-"}</TableCell>
                      <TableCell>{sku.period}节</TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive h-7 px-2"
                          onClick={() => handleDeleteSku(sku.id)}>删除</Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {course && course.skus.length === 0 && (
            <p className="text-center text-sm text-muted-foreground py-4">暂无规格</p>
          )}
          <div className="border-t pt-4 space-y-3">
            <p className="text-sm font-medium">添加新规格</p>
            <div className="space-y-2">
              <label className="text-sm text-muted-foreground">规格名称</label>
              <Input value={skuFormName} onChange={(e) => setSkuFormName(e.target.value)} placeholder="如 30课时包（可选）" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">标准价（元）*</label>
                <Input type="number" value={skuFormPrice} onChange={(e) => setSkuFormPrice(e.target.value)} placeholder="0.00" />
              </div>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">优惠价（元）</label>
                <Input type="number" value={skuFormPriceB} onChange={(e) => setSkuFormPriceB(e.target.value)} placeholder="留空同标准价" />
              </div>
              <div className="space-y-2">
                <label className="text-sm text-muted-foreground">课时数 *</label>
                <Input type="number" value={skuFormPeriod} onChange={(e) => setSkuFormPeriod(e.target.value)} placeholder="30" />
              </div>
            </div>
            <Button size="sm" onClick={handleAddSku} className="w-full">添加规格</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
