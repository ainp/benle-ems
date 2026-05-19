"use client";

/**
 * BullMQ 任务管理控制台
 *
 * 路径：/admin/jobs（仅 super_admin 可见）
 * 文档：docs/cron-catalog.md
 */

import { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import type { JobAction } from "@/lib/jobs/catalog";

interface JobCounts {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: number;
}

interface JobItem {
  name: string;
  description: string;
  owner: string;
  schedule: string;
  idempotencyKey: string;
  runbook: string;
  manualTriggerable: boolean;
  concurrency: number;
  nextRunAt: number | null;
  paused: boolean;
  counts: JobCounts;
}

export default function JobsAdminPage() {
  const { isSuperAdmin, status } = useAuth();
  const [items, setItems] = useState<JobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/admin/jobs");
      const j = await r.json();
      if (j.success) setItems(j.data.items);
      else toast.error(j.error?.message ?? "加载失败");
    } catch {
      toast.error("网络异常");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "authenticated" && isSuperAdmin) load();
  }, [status, isSuperAdmin, load]);

  const doAction = useCallback(async (name: string, action: JobAction) => {
    setActing(`${name}:${action}`);
    try {
      const r = await fetch(`/api/admin/jobs/${name}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success(`${action} 成功`);
        await load();
      } else {
        toast.error(j.error?.message ?? `${action} 失败`);
      }
    } catch {
      toast.error("网络异常");
    } finally {
      setActing(null);
    }
  }, [load]);

  if (status === "loading") return <div className="p-6 text-muted-foreground">加载中...</div>;
  if (!isSuperAdmin) {
    return <div className="p-6 text-destructive">无权访问：仅 super_admin 可见</div>;
  }

  return (
    <div className="h-full flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between shrink-0">
        <div>
          <h1 className="text-2xl font-semibold">任务管理（BullMQ）</h1>
          <p className="text-sm text-muted-foreground mt-1">
            cron 调度文档：<code>docs/cron-catalog.md</code>（铁律 20：改动必须同步更新）— 共 {items.length} 个任务
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open("/admin/jobs/board", "_blank")}
          >
            Bull Board 完整 UI
          </Button>
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            {loading ? "刷新中..." : "刷新"}
          </Button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>任务</TableHead>
              <TableHead>调度</TableHead>
              <TableHead>下次触发</TableHead>
              <TableHead>队列状态</TableHead>
              <TableHead>负责人</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((it) => (
              <TableRow key={it.name}>
                <TableCell>
                  <div className="font-mono font-medium">{it.name}</div>
                  <div className="text-xs text-muted-foreground mt-1 max-w-md">
                    {it.description}
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs whitespace-nowrap">
                  {it.schedule}
                  {it.paused && <Badge variant="destructive" className="ml-2">已暂停</Badge>}
                </TableCell>
                <TableCell className="text-xs">
                  {it.nextRunAt ? new Date(it.nextRunAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "—"}
                </TableCell>
                <TableCell className="text-xs">
                  <div className="flex gap-2 flex-wrap">
                    <span>等待 {it.counts.waiting}</span>
                    <span>处理中 {it.counts.active}</span>
                    <span className="text-green-600">完成 {it.counts.completed}</span>
                    {it.counts.failed > 0 && (
                      <span className="text-destructive">失败 {it.counts.failed}</span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-xs whitespace-nowrap">{it.owner}</TableCell>
                <TableCell className="text-right">
                  <div className="flex gap-2 justify-end">
                    {it.manualTriggerable && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={acting === `${it.name}:run`}
                        onClick={() => doAction(it.name, "run")}
                      >
                        立即运行
                      </Button>
                    )}
                    {it.paused ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={acting === `${it.name}:resume`}
                        onClick={() => doAction(it.name, "resume")}
                      >
                        恢复
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={acting === `${it.name}:pause`}
                        onClick={() => doAction(it.name, "pause")}
                      >
                        暂停
                      </Button>
                    )}
                    {it.counts.failed > 0 && (
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={acting === `${it.name}:retry-failed`}
                        onClick={() => doAction(it.name, "retry-failed")}
                      >
                        重试失败
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
