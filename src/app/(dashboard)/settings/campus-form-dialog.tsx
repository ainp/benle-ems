"use client";

import { useEffect, useState, useRef, useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Upload, X } from "lucide-react";
import { uploadImage } from "@/lib/upload";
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
  const [formContractCompanyName, setFormContractCompanyName] = useState("");
  const [formAddress, setFormAddress] = useState("");
  const [formContactName, setFormContactName] = useState("");
  const [formContactMobile, setFormContactMobile] = useState("");
  const [formCity, setFormCity] = useState("");
  const [formDistrict, setFormDistrict] = useState("");
  const [formContractLegalRep, setFormContractLegalRep] = useState("");
  const [formContractSealUrl, setFormContractSealUrl] = useState("");
  const [formPriceTier, setFormPriceTier] = useState("1");
  const [formSort, setFormSort] = useState("0");
  const [districts, setDistricts] = useState<string[]>([]);
  const [sealUploading, setSealUploading] = useState(false);
  const sealInputRef = useRef<HTMLInputElement>(null);
  const sealInputId = useId();
  const { mutate } = useMutation();

  // 城市变化时加载区划列表
  useEffect(() => {
    if (!formCity) { setDistricts([]); return; }
    fetch(`/api/school-dicts?districts=${encodeURIComponent(formCity)}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setDistricts(j.data); })
      .catch(() => setDistricts([]));
  }, [formCity]);

  // 打开弹窗时初始化表单
  useEffect(() => {
    if (open && editingCampus) {
      setFormName(editingCampus.name);
      setFormContractCompanyName(editingCampus.contractCompanyName || "");
      setFormAddress(editingCampus.address || "");
      setFormContactName(editingCampus.contactName || "");
      setFormContactMobile(editingCampus.contactMobile || "");
      setFormCity(editingCampus.city || "");
      setFormDistrict(editingCampus.district || "");
      setFormContractLegalRep(editingCampus.contractLegalRep || "");
      setFormContractSealUrl(editingCampus.contractSealUrl || "");
      setFormPriceTier(String(editingCampus.priceTier ?? 1));
      setFormSort(String(editingCampus.sort ?? 0));
    } else if (open) {
      setFormName(""); setFormContractCompanyName(""); setFormAddress("");
      setFormContactName(""); setFormContactMobile("");
      setFormCity(""); setFormDistrict("");
      setFormContractLegalRep(""); setFormContractSealUrl("");
      setFormPriceTier("1");
      setFormSort("0");
    }
  }, [open, editingCampus]);

  async function handleSubmit() {
    if (!formName.trim()) { toast.error("请输入校区名称"); return; }
    if (!formContractCompanyName.trim()) { toast.error("请输入公司全称"); return; }
    if (!formCity.trim()) { toast.error("请选择所在城市"); return; }
    if (!formDistrict.trim()) { toast.error("请选择区划"); return; }
    const body: Record<string, unknown> = {
      name: formName.trim(),
      contractCompanyName: formContractCompanyName.trim(),
      address: formAddress.trim() || undefined,
      contactName: formContactName.trim() || undefined,
      contactMobile: formContactMobile.trim() || undefined,
      city: formCity.trim(),
      district: formDistrict.trim(),
      contractLegalRep: formContractLegalRep.trim() || undefined,
      contractSealUrl: formContractSealUrl.trim() || undefined,
      priceTier: Number(formPriceTier),
      sort: Number(formSort) || 0,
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
        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
          <div className="space-y-2">
            <label className="text-sm font-medium">校区名称 *</label>
            <Input value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="例如: 海珠校区" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">公司全称 *</label>
            <Input value={formContractCompanyName} onChange={(e) => setFormContractCompanyName(e.target.value)} placeholder="合同甲方公司名称" />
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
              <Select value={formCity || "__none__"} onValueChange={(v) => { setFormCity(v === "__none__" ? "" : v); setFormDistrict(""); }}>
                <SelectTrigger><SelectValue placeholder="选择城市" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">请选择</SelectItem>
                  {availableCities.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input value={formCity} onChange={(e) => { setFormCity(e.target.value); setFormDistrict(""); }} placeholder="或手动输入" className="max-w-32" />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">区划 *</label>
            {districts.length > 0 ? (
              <Select value={formDistrict || "__none__"} onValueChange={(v) => setFormDistrict(v === "__none__" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="选择区划" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">请选择</SelectItem>
                  {districts.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <Input value={formDistrict} onChange={(e) => setFormDistrict(e.target.value)} placeholder="请先选择城市，或手动输入区划" />
            )}
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">法人/授权代表</label>
            <Input value={formContractLegalRep} onChange={(e) => setFormContractLegalRep(e.target.value)} placeholder="法人代表或授权代表姓名" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">合同章</label>
            {formContractSealUrl ? (
              <div className="relative inline-block">
                <img src={formContractSealUrl} alt="公章预览" className="h-24 w-24 object-contain border rounded" />
                <button
                  type="button"
                  className="absolute -top-2 -right-2 h-5 w-5 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center"
                  onClick={() => setFormContractSealUrl("")}
                >
                  <X className="h-3 w-3" />
                </button>
                <Button variant="outline" size="sm" className="mt-2 w-24" disabled={sealUploading} asChild>
                  <label htmlFor={sealInputId} className="cursor-pointer">
                    {sealUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : "更换"}
                  </label>
                </Button>
              </div>
            ) : (
              <label
                htmlFor={sealInputId}
                className={`flex flex-col items-center justify-center w-24 h-24 border-2 border-dashed rounded-lg transition-colors ${sealUploading ? "opacity-50 cursor-not-allowed" : "hover:border-primary cursor-pointer"}`}
              >
                {sealUploading ? (
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                ) : (
                  <>
                    <Upload className="h-6 w-6 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground mt-1">上传公章</span>
                  </>
                )}
              </label>
            )}
            <input
              ref={sealInputRef}
              id={sealInputId}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setSealUploading(true);
                try {
                  const result = await uploadImage(file, "system/seals");
                  setFormContractSealUrl(result.url);
                } catch {
                  toast.error("公章图片上传失败");
                } finally {
                  setSealUploading(false);
                  if (sealInputRef.current) sealInputRef.current.value = "";
                }
              }}
            />
            <p className="text-xs text-muted-foreground">合同 PDF 中盖章位置使用此图片</p>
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
          <div className="space-y-2">
            <label className="text-sm font-medium">排序</label>
            <Input type="number" value={formSort} onChange={(e) => setFormSort(e.target.value)} placeholder="0" />
            <p className="text-xs text-muted-foreground">数字越小越靠前，相同时按创建时间排序</p>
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
