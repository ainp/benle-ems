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
import type { CampusRow } from "./settings-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingCampus: CampusRow | null;
  availableCities: string[];
  onSuccess: () => void;
}

export function CampusFormDialog({ open, onOpenChange, editingCampus, availableCities, onSuccess }: Props) {
  const [formName, setFormName] = useState("");
  const [formShortName, setFormShortName] = useState("");
  const [formAddress, setFormAddress] = useState("");
  const [formContactName, setFormContactName] = useState("");
  const [formContactMobile, setFormContactMobile] = useState("");
  const [formPriceTier, setFormPriceTier] = useState("1");
  const [formCity, setFormCity] = useState("");
  const { mutate } = useMutation();

  useEffect(() => {
    if (open && editingCampus) {
      setFormName(editingCampus.name);
      setFormShortName(editingCampus.shortName || "");
      setFormAddress(editingCampus.address || "");
      setFormContactName(editingCampus.contactName || "");
      setFormContactMobile(editingCampus.contactMobile || "");
      setFormPriceTier(String(editingCampus.priceTier ?? 1));
      setFormCity(editingCampus.city || "");
    } else if (open) {
      setFormName(""); setFormShortName(""); setFormAddress("");
      setFormContactName(""); setFormContactMobile("");
      setFormPriceTier("1"); setFormCity("");
    }
  }, [open, editingCampus]);

  async function handleSubmit() {
    if (!formName.trim()) { toast.error("请输入校区名称"); return; }
    if (!formCity.trim()) { toast.error("请选择或输入城市"); return; }
    const body: Record<string, unknown> = {
      name: formName.trim(), shortName: formShortName.trim() || undefined,
      address: formAddress.trim() || undefined, contactName: formContactName.trim() || undefined,
      contactMobile: formContactMobile.trim() || undefined,
      priceTier: Number(formPriceTier), city: formCity.trim(),
    };
    const method = editingCampus ? "PUT" : "POST";
    const data = editingCampus ? { id: editingCampus.id, ...body } : body;
    const result = await mutate("/api/campuses", method, data);
    if (result) {
      toast.success(editingCampus ? "校区更新成功" : "校区创建成功");
      onOpenChange(false); onSuccess();
    } else {
      toast.error(editingCampus ? "更新失败" : "创建失败");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editingCampus ? "编辑校区" : "新增校区"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">校区名称 *</label>
            <Input value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="例如: 海珠校区" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">简称</label>
            <Input value={formShortName} onChange={(e) => setFormShortName(e.target.value)} placeholder="例如: HZ" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">地址</label>
            <Input value={formAddress} onChange={(e) => setFormAddress(e.target.value)} placeholder="校区详细地址" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">联系人</label>
            <Input value={formContactName} onChange={(e) => setFormContactName(e.target.value)} placeholder="负责人姓名" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">联系电话</label>
            <Input value={formContactMobile} onChange={(e) => setFormContactMobile(e.target.value)} placeholder="负责人电话" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">所在城市 *</label>
            <div className="flex gap-2">
              <Select value={formCity || "__none__"} onValueChange={(v) => setFormCity(v === "__none__" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="选择城市" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">请选择</SelectItem>
                  {availableCities.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input value={formCity} onChange={(e) => setFormCity(e.target.value)} placeholder="或手动输入" className="max-w-32" />
            </div>
            <p className="text-xs text-muted-foreground">用于关联学校字典，新增学校时自动按城市筛选</p>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">定价档位</label>
            <Select value={formPriceTier} onValueChange={setFormPriceTier}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">标准档</SelectItem>
                <SelectItem value="2">优惠档</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">优惠档校区下单时使用课时规格的优惠档价格</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit}>{editingCampus ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
