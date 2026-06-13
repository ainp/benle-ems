"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertCircle, Loader2 } from "lucide-react";

interface CampusOption {
  id: string;
  name: string;
}

interface SalesOption {
  id: string;
  nickname: string;
}

interface PreviewData {
  student: { id: string; name: string; mobile: string | null };
  fromCampus: { id: string; name: string };
  toCampus: { id: string; name: string };
  duplicate: { id: string; name: string; mobile: string | null; createdAt: string } | null;
  pendingOrders: number;
  remainPeriods: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  studentId: string;
  studentName: string;
  fromCampusName: string;
  onSuccess: () => void;
}

export function TransferCampusDialog({
  open, onOpenChange, studentId, studentName, fromCampusName, onSuccess,
}: Props) {
  const [campuses, setCampuses] = useState<CampusOption[]>([]);
  const [toCampusId, setToCampusId] = useState("");
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [salesOptions, setSalesOptions] = useState<SalesOption[]>([]);
  const [salesLoading, setSalesLoading] = useState(false);
  const [newSalesUserId, setNewSalesUserId] = useState("");
  const [newName, setNewName] = useState("");
  const [reason, setReason] = useState("");
  const [acknowledgePending, setAcknowledgePending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 加载校区列表（只显示当前用户有权限管理的校区，simple 模式）
  useEffect(() => {
    if (!open) return;
    fetch("/api/campuses?simple=true")
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setCampuses(j.data ?? []);
      })
      .catch(() => toast.error("加载校区列表失败"));
  }, [open]);

  // 重置状态
  useEffect(() => {
    if (!open) {
      setToCampusId("");
      setPreview(null);
      setSalesOptions([]);
      setNewSalesUserId("");
      setNewName("");
      setReason("");
      setAcknowledgePending(false);
    }
  }, [open]);

  // 选中目标校区后：调预检 + 加载该校区的 sales 用户列表
  async function loadPreview(campusId: string) {
    if (!campusId) {
      setPreview(null);
      setSalesOptions([]);
      return;
    }
    setPreviewLoading(true);
    setPreview(null);
    setNewName("");
    setNewSalesUserId("");
    setAcknowledgePending(false);
    try {
      const res = await fetch(`/api/students/${studentId}/transfer-campus?toCampusId=${campusId}`);
      const json = await res.json();
      if (!json.success) {
        toast.error(json.error?.message ?? "预检失败");
        setToCampusId("");
        return;
      }
      setPreview(json.data);
    } catch {
      toast.error("预检请求失败");
      setToCampusId("");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function loadSales(campusId: string) {
    if (!campusId) { setSalesOptions([]); return; }
    setSalesLoading(true);
    try {
      const res = await fetch(`/api/users?simple=true&roleCode=sales&campusId=${campusId}`);
      const json = await res.json();
      setSalesOptions(json.success ? (json.data ?? []) : []);
    } catch {
      setSalesOptions([]);
    } finally {
      setSalesLoading(false);
    }
  }

  function handleSelect(campusId: string) {
    setToCampusId(campusId);
    loadPreview(campusId);
    loadSales(campusId);
  }

  async function handleSubmit() {
    if (!toCampusId || !preview) return;

    if (!newSalesUserId) {
      toast.error("请选择新校区的课程顾问");
      return;
    }
    if (preview.duplicate && !newName.trim()) {
      toast.error("目标校区已有同名学生，请填写新姓名");
      return;
    }
    if ((preview.pendingOrders > 0 || preview.remainPeriods > 0) && !acknowledgePending) {
      toast.error("请勾选「我已知悉」后再提交");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/students/${studentId}/transfer-campus`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toCampusId,
          newSalesUserId,
          newName: preview.duplicate ? newName.trim() : undefined,
          reason: reason.trim() || undefined,
          acknowledgePending: acknowledgePending || undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        toast.error(json.error?.message ?? "转校区失败");
        return;
      }
      toast.success(
        `已将学生「${studentName}」从${fromCampusName}转入${preview.toCampus.name}`,
      );
      onSuccess();
      onOpenChange(false);
    } catch {
      toast.error("转校区请求失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>学生转校区</DialogTitle>
          <DialogDescription>
            将学生「{studentName}」从「{fromCampusName}」转入新校区。历史订单与课时仍归原校区，新业务在新校区开展。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="to-campus">目标校区 *</Label>
            <Select value={toCampusId} onValueChange={handleSelect}>
              <SelectTrigger id="to-campus">
                <SelectValue placeholder="请选择" />
              </SelectTrigger>
              <SelectContent>
                {campuses.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {previewLoading && (
            <div className="flex items-center gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />预检中...
            </div>
          )}

          {preview && (
            <>
              {/* 新校区课程顾问（必填） */}
              <div className="space-y-2">
                <Label htmlFor="new-sales">新校区课程顾问 *</Label>
                <Select value={newSalesUserId} onValueChange={setNewSalesUserId}>
                  <SelectTrigger id="new-sales">
                    <SelectValue placeholder={salesLoading ? "加载中..." : (salesOptions.length === 0 ? "目标校区暂无可选课程顾问" : "请选择")} />
                  </SelectTrigger>
                  <SelectContent>
                    {salesOptions.map((u) => (
                      <SelectItem key={u.id} value={u.id}>{u.nickname}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!salesLoading && salesOptions.length === 0 && (
                  <p className="text-xs text-amber-600">目标校区下未配置课程顾问，请先到「系统设置 → 用户管理」给该校区添加 sales 用户</p>
                )}
              </div>

              {/* 同名提示 */}
              {preview.duplicate && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm space-y-2">
                  <div className="flex items-start gap-2 text-amber-800">
                    <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                    <div className="flex-1">
                      <div className="font-medium">目标校区已存在同名学生</div>
                      <div className="text-xs mt-1">
                        「{preview.duplicate.name}」
                        {preview.duplicate.mobile && ` · 手机号 ${preview.duplicate.mobile}`}
                        {" · 创建于 "}{new Date(preview.duplicate.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="new-name" className="text-xs">为转入学生设置新姓名 *</Label>
                    <Input
                      id="new-name"
                      placeholder="例：张三（B校区）或 张小三"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      maxLength={100}
                    />
                  </div>
                </div>
              )}

              {/* 未完成订单/课时提示 */}
              {(preview.pendingOrders > 0 || preview.remainPeriods > 0) && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm space-y-2">
                  <div className="flex items-start gap-2 text-amber-800">
                    <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                    <div className="flex-1">
                      <div className="font-medium">原校区有未完成业务</div>
                      <div className="text-xs mt-1">
                        未完成订单 <strong>{preview.pendingOrders}</strong> 个，
                        剩余课时 <strong>{preview.remainPeriods}</strong> 节。
                        转出后这些数据仍归原校区销售/教师，新校区无法直接扣费。
                      </div>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox
                      checked={acknowledgePending}
                      onCheckedChange={(v) => setAcknowledgePending(!!v)}
                    />
                    我已知悉，仍要执行转校区
                  </label>
                </div>
              )}

              {/* 备注 */}
              <div className="space-y-2">
                <Label htmlFor="reason">备注（可选）</Label>
                <Textarea
                  id="reason"
                  placeholder="转校区原因，便于审计追溯"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  maxLength={500}
                />
              </div>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            取消
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!preview || !newSalesUserId || submitting || previewLoading}
          >
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            确认转入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
