"use client";

/**
 * 校区分配 tab — Campus.organizationId 重派（M2.3 阶段 5）
 *
 * 决策 D1：仅 HQ↔franchisee 单向
 *   - 当前页是 HQ：列出 HQ 名下校区（不展示「划入」入口，因为 HQ 是源不是目标）
 *   - 当前页是加盟商：列出本加盟商名下校区 + 「+ 划入校区」Dialog（候选 = HQ 校区）
 *   - 「移出」 = 把校区 organizationId 改回 HQ（解约/收回场景）
 *
 * 历史数据保护 banner：仅 Campus.organizationId 立即生效；
 * 历史 lead/order/student/payment 等业务表 organizationId 不会自动迁移
 */

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { Building2, AlertCircle } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

interface CampusRow {
  id: string;
  name: string;
  shortName: string | null;
  city: string | null;
  district: string | null;
  status: number;
  contactName: string | null;
  contactMobile: string | null;
  createdAt: string;
}

interface OrgOption {
  id: string;
  code: string;
  name: string;
  type: "direct" | "franchisee";
}

interface Props {
  orgId: string;
  orgName: string;
  isHQ: boolean;
}

export function CampusesTab({ orgId, orgName, isHQ }: Props) {
  const [campuses, setCampuses] = useState<CampusRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [hqOrgId, setHqOrgId] = useState<string>("");
  const [hqCampuses, setHqCampuses] = useState<CampusRow[]>([]);
  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [selectedHqCampusId, setSelectedHqCampusId] = useState<string>("");
  const [moveOutTarget, setMoveOutTarget] = useState<CampusRow | null>(null);
  const { mutate } = useMutation();

  const load = useCallback(() => {
    setLoading(true);
    fetch(`/api/admin/campuses/by-organization?organizationId=${orgId}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setCampuses(j.data); })
      .finally(() => setLoading(false));
  }, [orgId]);

  // 拉 HQ org 信息（用于「划入」候选源 + 「移出」目标）
  useEffect(() => {
    fetch("/api/organizations")
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          const hq = (j.data as OrgOption[]).find((o) => o.code === "HQ");
          if (hq) setHqOrgId(hq.id);
        }
      });
  }, []);

  // 加盟商页面：打开 Dialog 时拉 HQ 校区候选
  const loadHqCampuses = useCallback(() => {
    if (!hqOrgId) return;
    fetch(`/api/admin/campuses/by-organization?organizationId=${hqOrgId}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setHqCampuses(j.data); });
  }, [hqOrgId]);

  useEffect(() => { load(); }, [load]);

  function openAssign() {
    setSelectedHqCampusId("");
    loadHqCampuses();
    setAssignDialogOpen(true);
  }

  async function handleAssign() {
    if (!selectedHqCampusId) { toast.error("请选择要划入的校区"); return; }
    const result = await mutate(
      `/api/admin/campuses/${selectedHqCampusId}/organization`,
      "PATCH",
      { targetOrganizationId: orgId },
    );
    if (!result) return;
    toast.success("校区已划入");
    setAssignDialogOpen(false);
    load();
  }

  async function handleMoveOut() {
    if (!moveOutTarget || !hqOrgId) return;
    const result = await mutate(
      `/api/admin/campuses/${moveOutTarget.id}/organization`,
      "PATCH",
      { targetOrganizationId: hqOrgId },
    );
    if (!result) return;
    toast.success("校区已收回总部");
    setMoveOutTarget(null);
    load();
  }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="flex items-start gap-2 rounded-md border border-yellow-300 bg-yellow-50 dark:bg-yellow-950/30 px-3 py-2 text-xs">
        <AlertCircle className="h-4 w-4 shrink-0 text-yellow-700 dark:text-yellow-400 mt-0.5" />
        <p>
          校区重派后，仅<strong>未来新建数据</strong>归新主体；历史
          lead/order/student/payment/refund 等业务表的 organizationId
          <strong>不会自动迁移</strong>（保护原归属数据完整性）。Extension 缓存立即失效。
        </p>
      </div>

      <div className="shrink-0 flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {isHQ
            ? "HQ 总部直营校区。加盟商招商时通过加盟商详情页「划入校区」操作。"
            : `「${orgName}」名下校区。可「+ 划入 HQ 校区」或将本主体校区「移出回 HQ」。`}
        </p>
        {!isHQ && (
          <Button size="sm" onClick={openAssign}>
            <Building2 className="h-4 w-4 mr-1" />
            + 划入 HQ 校区
          </Button>
        )}
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 420px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>校区名称</TableHead>
                <TableHead>简称</TableHead>
                <TableHead>城市 / 区域</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>联系人</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {campuses.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="p-0">
                    <EmptyState
                      size="sm"
                      icon={Building2}
                      title={isHQ ? "HQ 名下暂无校区" : "该加盟商名下暂无校区"}
                      description={isHQ ? undefined : "点击「+ 划入 HQ 校区」开始"}
                    />
                  </TableCell>
                </TableRow>
              ) : campuses.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{c.shortName ?? "—"}</TableCell>
                  <TableCell className="text-xs">
                    {c.city ?? "—"} {c.district ? `/ ${c.district}` : ""}
                  </TableCell>
                  <TableCell>
                    <Badge variant={c.status === 1 ? "default" : "outline"}>
                      {c.status === 1 ? "营业" : "停业"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">
                    {c.contactName ?? "—"}
                    {c.contactMobile ? <span className="text-muted-foreground ml-2">{c.contactMobile}</span> : ""}
                  </TableCell>
                  <TableCell className="text-right">
                    {!isHQ && (
                      <Button size="sm" variant="outline" onClick={() => setMoveOutTarget(c)}>
                        移出回 HQ
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* 划入 HQ 校区 Dialog（仅加盟商页面） */}
      <Dialog open={assignDialogOpen} onOpenChange={setAssignDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>从 HQ 划入校区到「{orgName}」</DialogTitle>
          </DialogHeader>
          {hqCampuses.length === 0 ? (
            <EmptyState size="sm" icon={Building2} title="HQ 名下暂无可划出校区" />
          ) : (
            <div className="max-h-96 overflow-y-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10"></TableHead>
                    <TableHead>校区名称</TableHead>
                    <TableHead>城市 / 区域</TableHead>
                    <TableHead>状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {hqCampuses.map((c) => (
                    <TableRow
                      key={c.id}
                      onClick={() => setSelectedHqCampusId(c.id)}
                      className="cursor-pointer hover:bg-muted/50"
                    >
                      <TableCell>
                        <input
                          type="radio"
                          name="hqCampus"
                          checked={selectedHqCampusId === c.id}
                          onChange={() => setSelectedHqCampusId(c.id)}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="text-xs">
                        {c.city ?? "—"} {c.district ? `/ ${c.district}` : ""}
                      </TableCell>
                      <TableCell>
                        <Badge variant={c.status === 1 ? "default" : "outline"}>
                          {c.status === 1 ? "营业" : "停业"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignDialogOpen(false)}>取消</Button>
            <Button onClick={handleAssign} disabled={!selectedHqCampusId}>确认划入</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 移出回 HQ 确认 */}
      <AlertDialog open={!!moveOutTarget} onOpenChange={(open) => !open && setMoveOutTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>将校区「{moveOutTarget?.name}」收回 HQ？</AlertDialogTitle>
            <AlertDialogDescription>
              校区归属立即变更为 HQ 总部直营；历史业务数据 organizationId 不变。常见于加盟商解约/资产收回场景。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleMoveOut}>确认收回</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
