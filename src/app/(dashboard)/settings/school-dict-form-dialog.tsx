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
import type { SchoolDictRow } from "./settings-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: SchoolDictRow | null;
  onSuccess: () => void;
}

export function SchoolDictFormDialog({ open, onOpenChange, editing, onSuccess }: Props) {
  const [formName, setFormName] = useState("");
  const [formLevel, setFormLevel] = useState("");
  const [formCity, setFormCity] = useState("");
  const [formDistrict, setFormDistrict] = useState("");
  const [formAddress, setFormAddress] = useState("");
  const { mutate } = useMutation();

  useEffect(() => {
    if (open && editing) {
      setFormName(editing.name); setFormLevel(editing.level);
      setFormCity(editing.city); setFormDistrict(editing.district);
      setFormAddress(editing.address || "");
    } else if (open) {
      setFormName(""); setFormLevel(""); setFormCity(""); setFormDistrict(""); setFormAddress("");
    }
  }, [open, editing]);

  async function handleSubmit() {
    if (!formName.trim() || !formLevel || !formCity.trim() || !formDistrict.trim()) {
      toast.error("请填写完整信息"); return;
    }
    const body = { name: formName.trim(), level: formLevel, city: formCity.trim(), district: formDistrict.trim(), address: formAddress.trim() || undefined };
    if (editing) {
      const result = await mutate("/api/school-dicts", "PUT", { id: editing.id, ...body });
      if (result) { toast.success("更新成功"); onOpenChange(false); onSuccess(); }
    } else {
      const result = await mutate("/api/school-dicts", "POST", body);
      if (result) { toast.success("创建成功"); onOpenChange(false); onSuccess(); }
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? "编辑学校字典" : "新增学校字典"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">学校名称 *</label>
            <Input value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="例如: 珠海市香洲区翠景幼儿园" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-2">
              <label className="text-sm font-medium">类型 *</label>
              <Select value={formLevel} onValueChange={setFormLevel}>
                <SelectTrigger><SelectValue placeholder="选择" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="幼儿园">幼儿园</SelectItem>
                  <SelectItem value="小学">小学</SelectItem>
                  <SelectItem value="初中">初中</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">城市 *</label>
              <Input value={formCity} onChange={(e) => setFormCity(e.target.value)} placeholder="珠海" />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">区划 *</label>
              <Input value={formDistrict} onChange={(e) => setFormDistrict(e.target.value)} placeholder="香洲区" />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">地址</label>
            <Input value={formAddress} onChange={(e) => setFormAddress(e.target.value)} placeholder="学校详细地址" />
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
