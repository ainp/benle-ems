"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";

export interface OrganizationRow {
  id: string;
  code: string;
  name: string;
  shortName?: string | null;
  type: "direct" | "franchisee";
  status: number;
  legalEntityName?: string | null;
  legalRepName?: string | null;
  taxId?: string | null;
  contactName?: string | null;
  contactMobile?: string | null;
  contactEmail?: string | null;
  address?: string | null;
  joinedAt?: string | null;
  expiresAt?: string | null;
  brandName?: string | null;
  bdManager?: { id: string; nickname: string } | null;
  _count?: { campuses: number; users: number };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  org: OrganizationRow | null;
  onSuccess: () => void;
}

const CODE_PATTERN = /^[A-Za-z0-9_]+$/;

export function OrganizationFormDialog({ open, onOpenChange, org, onSuccess }: Props) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [type, setType] = useState<"direct" | "franchisee">("franchisee");
  const [status, setStatus] = useState("1");
  const [legalEntityName, setLegalEntityName] = useState("");
  const [legalRepName, setLegalRepName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactMobile, setContactMobile] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [address, setAddress] = useState("");
  const [joinedAt, setJoinedAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [brandName, setBrandName] = useState("");
  const { mutate } = useMutation();

  useEffect(() => {
    if (!open) return;
    if (org) {
      setCode(org.code);
      setName(org.name);
      setShortName(org.shortName ?? "");
      setType(org.type);
      setStatus(String(org.status));
      setLegalEntityName(org.legalEntityName ?? "");
      setLegalRepName(org.legalRepName ?? "");
      setTaxId(org.taxId ?? "");
      setContactName(org.contactName ?? "");
      setContactMobile(org.contactMobile ?? "");
      setContactEmail(org.contactEmail ?? "");
      setAddress(org.address ?? "");
      setJoinedAt(org.joinedAt ? new Date(org.joinedAt).toISOString().slice(0, 10) : "");
      setExpiresAt(org.expiresAt ? new Date(org.expiresAt).toISOString().slice(0, 10) : "");
      setBrandName(org.brandName ?? "");
    } else {
      setCode(""); setName(""); setShortName("");
      setType("franchisee"); setStatus("1");
      setLegalEntityName(""); setLegalRepName(""); setTaxId("");
      setContactName(""); setContactMobile(""); setContactEmail("");
      setAddress(""); setJoinedAt(""); setExpiresAt(""); setBrandName("");
    }
  }, [open, org]);

  async function handleSubmit() {
    if (!name.trim()) { toast.error("请输入加盟商名称"); return; }
    if (!org) {
      // 创建：code 必填+格式校验
      if (!code.trim() || code.trim().length < 2) { toast.error("编号至少 2 个字符"); return; }
      if (!CODE_PATTERN.test(code.trim())) { toast.error("编号仅支持英文/数字/下划线"); return; }
      if (code.trim() === "HQ") { toast.error("HQ 编号保留给总部"); return; }
    }

    const baseBody: Record<string, unknown> = {
      name: name.trim(),
      shortName: shortName.trim() || (org ? null : undefined),
      status: Number(status),
      legalEntityName: legalEntityName.trim() || (org ? null : undefined),
      legalRepName: legalRepName.trim() || (org ? null : undefined),
      taxId: taxId.trim() || (org ? null : undefined),
      contactName: contactName.trim() || (org ? null : undefined),
      contactMobile: contactMobile.trim() || (org ? null : undefined),
      contactEmail: contactEmail.trim() || (org ? null : undefined),
      address: address.trim() || (org ? null : undefined),
      joinedAt: joinedAt ? new Date(joinedAt).toISOString() : (org ? null : undefined),
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : (org ? null : undefined),
      brandName: brandName.trim() || (org ? null : undefined),
    };
    const method = org ? "PUT" : "POST";
    const data = org ? { id: org.id, ...baseBody } : { code: code.trim(), type, ...baseBody };
    const result = await mutate("/api/organizations", method, data);
    if (result) {
      toast.success(org ? "加盟商更新成功" : "加盟商创建成功");
      onOpenChange(false); onSuccess();
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{org ? "编辑加盟商" : "新增加盟商"}</DialogTitle></DialogHeader>
        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>编号 <span className="text-red-500">*</span></Label>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="如 FRANCHISE_001"
                disabled={!!org}
              />
              <p className="text-xs text-muted-foreground mt-1">
                {org ? "编号创建后不可修改" : "英文/数字/下划线，2 字符以上"}
              </p>
            </div>
            <div>
              <Label>类型 <span className="text-red-500">*</span></Label>
              <Select value={type} onValueChange={(v) => setType(v as "direct" | "franchisee")} disabled={!!org}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="direct">直营（HQ）</SelectItem>
                  <SelectItem value="franchisee">加盟商</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>名称 <span className="text-red-500">*</span></Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如 XX 区代理" />
            </div>
            <div>
              <Label>简称</Label>
              <Input value={shortName} onChange={(e) => setShortName(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>品牌名</Label>
              <Input value={brandName} onChange={(e) => setBrandName(e.target.value)} />
            </div>
            <div>
              <Label>状态</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">活跃</SelectItem>
                  <SelectItem value="0">停用</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="border-t pt-4">
            <p className="text-sm font-medium mb-2">法人 / 财税信息</p>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>法人主体名称</Label>
                <Input value={legalEntityName} onChange={(e) => setLegalEntityName(e.target.value)} />
              </div>
              <div>
                <Label>法定代表人</Label>
                <Input value={legalRepName} onChange={(e) => setLegalRepName(e.target.value)} />
              </div>
              <div>
                <Label>税号</Label>
                <Input value={taxId} onChange={(e) => setTaxId(e.target.value)} />
              </div>
            </div>
          </div>

          <div className="border-t pt-4">
            <p className="text-sm font-medium mb-2">联系方式</p>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>联系人</Label>
                <Input value={contactName} onChange={(e) => setContactName(e.target.value)} />
              </div>
              <div>
                <Label>联系电话</Label>
                <Input value={contactMobile} onChange={(e) => setContactMobile(e.target.value)} />
              </div>
              <div>
                <Label>联系邮箱</Label>
                <Input value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
              </div>
              <div>
                <Label>地址</Label>
                <Input value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
            </div>
          </div>

          <div className="border-t pt-4">
            <p className="text-sm font-medium mb-2">加盟期限</p>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>开始日期</Label>
                <Input type="date" value={joinedAt} onChange={(e) => setJoinedAt(e.target.value)} />
              </div>
              <div>
                <Label>结束日期</Label>
                <Input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
              </div>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit}>{org ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
