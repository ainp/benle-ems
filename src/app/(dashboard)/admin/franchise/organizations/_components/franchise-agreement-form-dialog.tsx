"use client";

import { useEffect, useState, useRef } from "react";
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
import type { FranchiseAgreementRow } from "./types";

interface OrgOption { id: string; code: string; name: string; type: "direct" | "franchisee"; status: number }

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agreement: FranchiseAgreementRow | null; // null = 新建
  onSuccess: () => void;
  /**
   * 详情页 agreements tab 锁定模式：组织 id + 名称已知，跳过 picker
   */
  lockedOrg?: { id: string; name: string; code: string };
}

const ROYALTY_BASE_LABELS: Record<string, string> = {
  gross_revenue: "毛收入（gross_revenue）",
  net_revenue: "净收入（net_revenue）",
  tuition_only: "仅学费（tuition_only）",
};

function toDateInput(iso: string | Date | null | undefined): string {
  if (!iso) return "";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function dateToIso(s: string): string | null {
  if (!s) return null;
  return new Date(`${s}T00:00:00.000Z`).toISOString();
}

export function FranchiseAgreementFormDialog({ open, onOpenChange, agreement, onSuccess, lockedOrg }: Props) {
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [contractNo, setContractNo] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [effectiveTo, setEffectiveTo] = useState("");
  const [status, setStatus] = useState<number>(2);
  const [royaltyRatePct, setRoyaltyRatePct] = useState("15"); // UI 显示百分比
  const [royaltyBase, setRoyaltyBase] = useState<string>("gross_revenue");
  const [monthlyManagementFee, setMonthlyManagementFee] = useState("0");
  const [minMonthlyRevenue, setMinMonthlyRevenue] = useState("");
  const [settlementDay, setSettlementDay] = useState("10");
  const [contractPdfUrl, setContractPdfUrl] = useState<string | null>(null);
  const [signedAt, setSignedAt] = useState("");
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { mutate } = useMutation();

  const isEdit = !!agreement;
  const editLocked = isEdit && agreement.status !== 2;

  useEffect(() => {
    if (!open) return;
    // lockedOrg 模式：跳过 org picker 数据拉取（详情页已知主体）
    if (!lockedOrg) {
      fetch("/api/organizations")
        .then((r) => r.json())
        .then((j) => {
          if (j.success && Array.isArray(j.data)) {
            setOrgs(j.data.filter((o: OrgOption) => o.type === "franchisee" && o.status === 1));
          }
        })
        .catch(() => {});
    }

    if (agreement) {
      setOrganizationId(agreement.organizationId);
      setContractNo(agreement.contractNo);
      setEffectiveFrom(toDateInput(agreement.effectiveFrom));
      setEffectiveTo(toDateInput(agreement.effectiveTo));
      setStatus(agreement.status);
      setRoyaltyRatePct((Number(agreement.royaltyRate) * 100).toString());
      setRoyaltyBase(agreement.royaltyBase);
      setMonthlyManagementFee(String(agreement.monthlyManagementFee ?? 0));
      setMinMonthlyRevenue(agreement.minMonthlyRevenue != null ? String(agreement.minMonthlyRevenue) : "");
      setSettlementDay(String(agreement.settlementDay ?? 10));
      setContractPdfUrl(agreement.contractPdfUrl);
      setSignedAt(toDateInput(agreement.signedAt));
    } else {
      setOrganizationId(lockedOrg?.id ?? ""); setContractNo("");
      setEffectiveFrom(""); setEffectiveTo(""); setStatus(2);
      setRoyaltyRatePct("15"); setRoyaltyBase("gross_revenue");
      setMonthlyManagementFee("0"); setMinMonthlyRevenue("");
      setSettlementDay("10"); setContractPdfUrl(null); setSignedAt("");
    }
  }, [open, agreement, lockedOrg]);

  async function handleUploadPdf(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.type !== "application/pdf") {
      toast.error("请选择 PDF 文件");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", f);
      fd.append("folder", "franchise/agreements");
      const r = await fetch("/api/upload", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j?.error?.message ?? "上传失败");
      setContractPdfUrl(j.data.url);
      toast.success("PDF 上传成功");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSubmit() {
    if (!isEdit) {
      if (!organizationId) { toast.error("请选择加盟商"); return; }
      if (!contractNo) { toast.error("请输入合同编号"); return; }
    }
    if (!effectiveFrom || !effectiveTo) { toast.error("请填写生效/终止日期"); return; }

    const rateNum = Number(royaltyRatePct);
    if (Number.isNaN(rateNum) || rateNum < 0 || rateNum > 100) {
      toast.error("分润率应在 0-100% 之间"); return;
    }

    const payload: Record<string, unknown> = {
      effectiveFrom: dateToIso(effectiveFrom),
      effectiveTo: dateToIso(effectiveTo),
      status,
      royaltyRate: rateNum / 100,
      royaltyBase,
      monthlyManagementFee: Number(monthlyManagementFee) || 0,
      minMonthlyRevenue: minMonthlyRevenue ? Number(minMonthlyRevenue) : null,
      settlementDay: Number(settlementDay) || 10,
      contractPdfUrl: contractPdfUrl ?? null,
      signedAt: signedAt ? dateToIso(signedAt) : null,
    };
    if (!isEdit) {
      payload.organizationId = organizationId;
      payload.contractNo = contractNo;
    } else {
      payload.id = agreement!.id;
    }

    const url = "/api/franchise-agreements";
    const method = isEdit ? "PUT" : "POST";
    const result = await mutate(url, method, payload);
    if (result) {
      toast.success(isEdit ? "协议更新成功" : "协议创建成功");
      onOpenChange(false); onSuccess();
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "编辑加盟协议" : "新增加盟协议"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2">
          {/* 基本 */}
          <section className="space-y-3">
            <h4 className="text-sm font-medium text-muted-foreground">基本</h4>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>加盟商 <span className="text-red-500">*</span></Label>
                {lockedOrg ? (
                  <div className="h-9 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                    {lockedOrg.name}{" "}
                    <span className="text-xs text-muted-foreground font-mono">（{lockedOrg.code}）</span>
                  </div>
                ) : (
                  <Select value={organizationId} onValueChange={setOrganizationId} disabled={isEdit}>
                    <SelectTrigger><SelectValue placeholder="选择加盟商" /></SelectTrigger>
                    <SelectContent>
                      {orgs.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.name} <span className="text-xs text-muted-foreground font-mono">（{o.code}）</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {isEdit && !lockedOrg && <p className="text-xs text-muted-foreground mt-1">加盟商绑定后不可改</p>}
              </div>
              <div>
                <Label>合同编号 <span className="text-red-500">*</span></Label>
                <Input value={contractNo} onChange={(e) => setContractNo(e.target.value)} disabled={isEdit} placeholder="FA-2026-001" />
                {isEdit && <p className="text-xs text-muted-foreground mt-1">编号建立后不可改</p>}
              </div>
            </div>
            <div>
              <Label>状态</Label>
              <Select value={String(status)} onValueChange={(v) => setStatus(Number(v))} disabled={editLocked}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">待签（2）</SelectItem>
                  <SelectItem value="1">生效中（1）</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </section>

          {/* 时间 */}
          <section className="space-y-3">
            <h4 className="text-sm font-medium text-muted-foreground">时间</h4>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>生效起始 <span className="text-red-500">*</span></Label>
                <Input type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} disabled={editLocked} />
              </div>
              <div>
                <Label>生效截止 <span className="text-red-500">*</span></Label>
                <Input type="date" value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} disabled={editLocked} />
              </div>
              <div>
                <Label>实际签约日</Label>
                <Input type="date" value={signedAt} onChange={(e) => setSignedAt(e.target.value)} disabled={editLocked} />
              </div>
            </div>
          </section>

          {/* 分润规则 */}
          <section className="space-y-3">
            <h4 className="text-sm font-medium text-muted-foreground">分润规则</h4>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>分润率（%）</Label>
                <Input type="number" min={0} max={100} step={0.01} value={royaltyRatePct} onChange={(e) => setRoyaltyRatePct(e.target.value)} disabled={editLocked} />
              </div>
              <div>
                <Label>分润基准</Label>
                <Select value={royaltyBase} onValueChange={setRoyaltyBase} disabled={editLocked}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(ROYALTY_BASE_LABELS).map(([v, l]) => (
                      <SelectItem key={v} value={v}>{l}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>月管理费（元）</Label>
                <Input type="number" min={0} step={0.01} value={monthlyManagementFee} onChange={(e) => setMonthlyManagementFee(e.target.value)} disabled={editLocked} />
              </div>
              <div>
                <Label>保底月营收（元，可选）</Label>
                <Input type="number" min={0} step={0.01} value={minMonthlyRevenue} onChange={(e) => setMinMonthlyRevenue(e.target.value)} disabled={editLocked} />
              </div>
              <div>
                <Label>结算日（每月几号结上月）</Label>
                <Input type="number" min={1} max={31} value={settlementDay} onChange={(e) => setSettlementDay(e.target.value)} disabled={editLocked} />
              </div>
            </div>
          </section>

          {/* 合同 PDF */}
          <section className="space-y-3">
            <h4 className="text-sm font-medium text-muted-foreground">合同 PDF</h4>
            <div className="flex items-center gap-3">
              <input ref={fileInputRef} type="file" accept="application/pdf" onChange={handleUploadPdf} className="hidden" disabled={editLocked || uploading} />
              <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} disabled={editLocked || uploading}>
                {uploading ? "上传中..." : contractPdfUrl ? "重新上传" : "上传 PDF"}
              </Button>
              {contractPdfUrl ? (
                <a href={contractPdfUrl} target="_blank" rel="noreferrer" className="text-xs text-blue-600 underline truncate flex-1">
                  {contractPdfUrl}
                </a>
              ) : (
                <span className="text-xs text-muted-foreground">未上传</span>
              )}
              {contractPdfUrl && !editLocked && (
                <Button variant="ghost" size="sm" onClick={() => setContractPdfUrl(null)}>清除</Button>
              )}
            </div>
          </section>

          {editLocked && (
            <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded p-2">
              当前协议状态为「{agreement?.status === 1 ? "生效中" : "已终止"}」，不可编辑字段；如需变更请走「终止」+「重新签订」流程。
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={editLocked}>{isEdit ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
