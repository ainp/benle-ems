"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { GoodsRow } from "./settings-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: GoodsRow | null;
  onSuccess: () => void;
}

export function GoodsFormDialog({ open, onOpenChange, editing, onSuccess }: Props) {
  const [formName, setFormName] = useState("");
  const [formCategoryType, setFormCategoryType] = useState("material");
  const [formPrice, setFormPrice] = useState("");
  const [formPriceB, setFormPriceB] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formSort, setFormSort] = useState("0");
  const { mutate } = useMutation();

  useEffect(() => {
    if (open && editing) {
      setFormName(editing.name); setFormCategoryType(editing.categoryType);
      setFormPrice(String(editing.price / 100));
      setFormPriceB(editing.priceB != null ? String(editing.priceB / 100) : "");
      setFormDescription(editing.description || ""); setFormSort(String(editing.sort));
    } else if (open) {
      setFormName(""); setFormCategoryType("material"); setFormPrice("");
      setFormPriceB(""); setFormDescription(""); setFormSort("0");
    }
  }, [open, editing]);

  async function handleSubmit() {
    if (!formName.trim() || !formPrice) { toast.error("请填写商品名称和价格"); return; }
    const body = {
      name: formName.trim(), categoryType: formCategoryType,
      price: Math.round(Number(formPrice) * 100),
      priceB: formPriceB ? Math.round(Number(formPriceB) * 100) : undefined,
      description: formDescription.trim() || undefined, sort: Number(formSort) || 0,
    };
    const method = editing ? "PUT" : "POST";
    const data = editing ? { id: editing.id, ...body } : body;
    const result = await mutate("/api/goods", method, data);
    if (result) {
      toast.success(editing ? "商品更新成功" : "商品创建成功");
      onOpenChange(false); onSuccess();
    } else {
      toast.error(editing ? "更新失败" : "创建失败");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? "编辑商品" : "新增商品"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">商品名称 *</label>
            <Input value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="如：教材-XXX" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">商品类型</label>
            <Select value={formCategoryType} onValueChange={setFormCategoryType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="material">教材教辅</SelectItem>
                <SelectItem value="other">其他</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">标准价（元）*</label>
              <Input type="number" value={formPrice} onChange={(e) => setFormPrice(e.target.value)} placeholder="0.00" />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">优惠价（元）</label>
              <Input type="number" value={formPriceB} onChange={(e) => setFormPriceB(e.target.value)} placeholder="留空同标准价" />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">描述</label>
            <Input value={formDescription} onChange={(e) => setFormDescription(e.target.value)} placeholder="商品描述（可选）" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">排序</label>
            <Input type="number" value={formSort} onChange={(e) => setFormSort(e.target.value)} placeholder="0" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit}>{editing ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
