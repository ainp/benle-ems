"use client";
import { BadgePercent } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatMoney } from "@/lib/money";
import type { DiscountPolicyRow } from "./settings-types";
import {
  discountPolicyTypeLabels, discountPolicyApplyToLabels,
  approverTypeLabels, businessTypeLabels,
} from "./settings-types";
import { DiscountPolicyFormDialog } from "./discount-policy-form-dialog";
import { SalesMonthTargetCard } from "./sales-month-target-card";

interface RenewThresholds {
  rollingThreshold: number;
  seasonalThreshold: number;
}

export function DiscountPoliciesTab() {
  const [policies, setPolicies] = useState<DiscountPolicyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<DiscountPolicyRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DiscountPolicyRow | null>(null);
  const [activeTab, setActiveTab] = useState<"new" | "renew">("new");

  const [thresholds, setThresholds] = useState<RenewThresholds | null>(null);
  const [thresholdEdit, setThresholdEdit] = useState<RenewThresholds | null>(null);
  const [savingThreshold, setSavingThreshold] = useState(false);

  const loadPolicies = useCallback(() => {
    setLoading(true);
    fetch("/api/discount-policies")
      .then((r) => r.json())
      .then((j) => { if (j.success) setPolicies(j.data); })
      .finally(() => setLoading(false));
  }, []);

  const loadThresholds = useCallback(() => {
    fetch("/api/admin/system-configs/renew-thresholds")
      .then((r) => r.json())
      .then((j) => { if (j.success) setThresholds(j.data); });
  }, []);

  useEffect(() => { loadPolicies(); loadThresholds(); }, [loadPolicies, loadThresholds]);

  function openCreate() { setEditing(null); setDialogOpen(true); }
  function openEdit(p: DiscountPolicyRow) { setEditing(p); setDialogOpen(true); }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/discount-policies?id=${deleteTarget.id}`, { method: "DELETE" });
    const json = await res.json();
    const { toast } = await import("sonner");
    if (json.success) {
      toast.success("优惠政策已删除"); setDeleteTarget(null); loadPolicies();
    } else {
      toast.error(json.error?.message || "删除失败");
    }
  }

  async function handleToggleStatus(p: DiscountPolicyRow) {
    const newStatus = p.status === 1 ? 0 : 1;
    const res = await fetch("/api/discount-policies", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: p.id, status: newStatus }),
    });
    const json = await res.json();
    if (json.success) {
      const { toast } = await import("sonner");
      toast.success(newStatus === 1 ? "已启用" : "已停用"); loadPolicies();
    }
  }

  async function handleSaveThreshold() {
    if (!thresholdEdit) return;
    setSavingThreshold(true);
    const res = await fetch("/api/admin/system-configs/renew-thresholds", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(thresholdEdit),
    });
    const json = await res.json();
    const { toast } = await import("sonner");
    if (json.success) {
      setThresholds(json.data); setThresholdEdit(null); toast.success("续费门槛已更新");
    } else {
      toast.error(json.error?.message || "更新失败（仅 super_admin 可调）");
    }
    setSavingThreshold(false);
  }

  // 当前 Tab 过滤 + 优惠档未配置统计
  const filtered = useMemo(() =>
    policies.filter((p) => (p.businessType ?? "new") === activeTab),
    [policies, activeTab]);
  const missingValueBCount = useMemo(() =>
    policies.filter((p) => (p.businessType ?? "new") === "new" && p.type === 1 && p.value > 0 && p.valueB == null).length,
    [policies]);

  return (
    <div className="h-full flex flex-col gap-4">
      {/* 优惠档未配置 banner（仅招新政策受影响：valueB=null 在优惠档校区不可见） */}
      {missingValueBCount > 0 && activeTab === "new" && (
        <div className="shrink-0 rounded-md border border-red-300 bg-red-50 text-red-900 px-3 py-2 text-sm">
          ⚠️ 有 {missingValueBCount} 条招新政策未配置优惠档金额（valueB），优惠档校区下单时这些政策不可见。点击政策右侧「编辑」补填。
        </div>
      )}

      <div className="shrink-0 flex items-center justify-between gap-3">
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "new" | "renew")}>
          <TabsList>
            <TabsTrigger value="new">招新政策</TabsTrigger>
            <TabsTrigger value="renew">续费政策</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button size="sm" onClick={openCreate}>新增{activeTab === "new" ? "招新" : "续费"}政策</Button>
      </div>

      {/* 销售月目标（默认）— 与销售首页业绩进度环关联，与 tab 切换无关 */}
      <SalesMonthTargetCard />

      {/* 续费资格门槛配置（仅在「续费政策」Tab 下显示——与招新政策无关） */}
      {activeTab === "renew" && (
        <div className="shrink-0 rounded-md border bg-muted/30 p-3">
          <div className="flex items-center gap-4 flex-wrap">
            <span className="text-sm font-medium">续费资格门槛（OR 关系任一满足即激活）：</span>
            <label className="flex items-center gap-2 text-sm">
              rolling 历史课时 ≥
              <Input type="number" min={0} className="w-20 h-8"
                value={thresholdEdit?.rollingThreshold ?? thresholds?.rollingThreshold ?? ""}
                onChange={(e) => setThresholdEdit({
                  rollingThreshold: parseInt(e.target.value || "0", 10),
                  seasonalThreshold: thresholdEdit?.seasonalThreshold ?? thresholds?.seasonalThreshold ?? 30,
                })} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              或 multi-seasonal 历史课时 ≥
              <Input type="number" min={0} className="w-20 h-8"
                value={thresholdEdit?.seasonalThreshold ?? thresholds?.seasonalThreshold ?? ""}
                onChange={(e) => setThresholdEdit({
                  rollingThreshold: thresholdEdit?.rollingThreshold ?? thresholds?.rollingThreshold ?? 40,
                  seasonalThreshold: parseInt(e.target.value || "0", 10),
                })} />
            </label>
            {thresholdEdit && (
              <Button size="sm" disabled={savingThreshold} onClick={handleSaveThreshold}>
                {savingThreshold ? "保存中..." : "保存"}
              </Button>
            )}
            {thresholdEdit && (
              <Button size="sm" variant="ghost" onClick={() => setThresholdEdit(null)}>取消</Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">仅 super_admin 可修改；门槛按同 CourseCategory 累计的历史已购课时（已支付未全退订单）判定</p>
        </div>
      )}

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 380px)" }}>
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead className="w-12">排序</TableHead>
                <TableHead>名称</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>作用对象</TableHead>
                <TableHead>标准档金额</TableHead>
                <TableHead>优惠档金额</TableHead>
                <TableHead>审批人</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="p-0"><EmptyState size="sm" icon={BadgePercent} title={`暂无${businessTypeLabels[activeTab]}政策`} /></TableCell></TableRow>
              ) : filtered.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{p.sort}</TableCell>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell><Badge variant="outline">{discountPolicyTypeLabels[p.type]}</Badge></TableCell>
                  <TableCell>
                    <Badge variant="secondary">{discountPolicyApplyToLabels[p.applyTo ?? "tuition"]}</Badge>
                  </TableCell>
                  <TableCell>{renderPolicyValue(p, p.value, false)}</TableCell>
                  <TableCell>{renderPolicyValue(p, p.valueB, true)}</TableCell>
                  <TableCell>
                    {p.needApproval ? (
                      <>
                        <span className="text-sm">{approverTypeLabels[p.approverType]}</span>
                        {p.approverUser && (
                          <span className="text-xs text-muted-foreground ml-1">({p.approverUser.nickname})</span>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">免审批</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={p.status === 1 ? "default" : "secondary"}
                      className="cursor-pointer"
                      onClick={() => handleToggleStatus(p)}
                    >
                      {p.status === 1 ? "启用" : "停用"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(p)}>编辑</Button>
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(p)}>删除</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <DiscountPolicyFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        defaultBusinessType={activeTab}
        onSuccess={loadPolicies} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除优惠政策</AlertDialogTitle>
            <AlertDialogDescription>确定要删除「{deleteTarget?.name}」吗？已被订单使用的政策无法删除，请改为停用。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function renderPolicyValue(p: DiscountPolicyRow, value: number | null, _isB: boolean) {
  if (value == null) return <span className="text-muted-foreground text-xs">未配置</span>;
  if (p.type === 2) return `${formatMoney(value)}/季`;
  // type=1 / type=3 都是固定减免
  return formatMoney(value);
}
