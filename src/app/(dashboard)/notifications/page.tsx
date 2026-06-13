"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, CheckCheck, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: Record<string, unknown> | null;
  relatedType: string | null;
  relatedId: string | null;
  readAt: string | null;
  createdAt: string;
}

const TYPE_LABELS: Record<string, string> = {
  sales_low_balance: "学生课时告急（销售）",
  parent_renewal_urgent: "学生课时告急（家长）",
  weekly_report_ready: "经营周报",
  monthly_report_ready: "经营月报",
  yearly_report_ready: "经营年报",
};

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [total, setTotal] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [filterType, setFilterType] = useState<string>("all");
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [loading, setLoading] = useState(false);

  const fetchList = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (filterType !== "all") params.set("type", filterType);
      if (onlyUnread) params.set("onlyUnread", "true");
      const r = await fetch(`/api/notifications?${params}`, { cache: "no-store" });
      const d = await r.json();
      if (d?.success) {
        setItems(d.data.items);
        setUnreadCount(d.data.unreadCount);
        setTotal(d.meta?.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, filterType, onlyUnread]);

  useEffect(() => { fetchList(); }, [fetchList]);

  const handleMarkRead = async (id: string) => {
    const r = await fetch(`/api/notifications/${id}/read`, { method: "PATCH" });
    const d = await r.json();
    if (d?.success) {
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } else {
      toast.error(d?.error?.message ?? "操作失败");
    }
  };

  const handleMarkAllRead = async () => {
    const r = await fetch(`/api/notifications/mark-all-read`, { method: "POST" });
    const d = await r.json();
    if (d?.success) {
      toast.success(`已标记 ${d.data.updated} 条为已读`);
      fetchList();
    } else {
      toast.error(d?.error?.message ?? "操作失败");
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Bell className="h-6 w-6 text-muted-foreground" />
          <h1 className="text-xl font-semibold">站内消息</h1>
          {unreadCount > 0 && <Badge variant="destructive">{unreadCount} 未读</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <Select value={filterType} onValueChange={(v) => { setPage(1); setFilterType(v); }}>
            <SelectTrigger className="w-[200px]">
              <SelectValue placeholder="筛选类型" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部类型</SelectItem>
              <SelectItem value="sales_low_balance">{TYPE_LABELS.sales_low_balance}</SelectItem>
              <SelectItem value="parent_renewal_urgent">{TYPE_LABELS.parent_renewal_urgent}</SelectItem>
              <SelectItem value="weekly_report_ready">{TYPE_LABELS.weekly_report_ready}</SelectItem>
              <SelectItem value="monthly_report_ready">{TYPE_LABELS.monthly_report_ready}</SelectItem>
              <SelectItem value="yearly_report_ready">{TYPE_LABELS.yearly_report_ready}</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant={onlyUnread ? "default" : "outline"}
            size="sm"
            onClick={() => { setPage(1); setOnlyUnread((v) => !v); }}
          >
            仅看未读
          </Button>
          <Button variant="outline" size="sm" onClick={handleMarkAllRead} disabled={unreadCount === 0}>
            <CheckCheck className="mr-1 h-4 w-4" />
            全部已读
          </Button>
        </div>
      </div>

      <Card className="flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 220px)" }}>
        {loading && items.length === 0 ? (
          <div className="px-6 py-20 text-center text-sm text-muted-foreground">加载中...</div>
        ) : items.length === 0 ? (
          onlyUnread || filterType !== "all" ? (
            <EmptyState icon={Inbox} title="没有符合条件的消息" description="试试切换类型筛选或关闭「仅看未读」" />
          ) : (
            <EmptyState icon={Inbox} title="暂无消息" description="课时告急提醒、经营周月报等通知会出现在这里" />
          )
        ) : (
          <div className="divide-y">
            {items.map((n) => {
              const body = (n.body ?? {}) as Record<string, string | number>;
              const courseName = typeof body.courseName === "string" ? body.courseName : null;
              const modeLabel = typeof body.deliveryModeLabel === "string" ? body.deliveryModeLabel : null;
              const remaining = typeof body.remainingHours === "number" ? body.remainingHours : null;
              const link = typeof body.link === "string" ? body.link : null;
              const hint = typeof body.actionHint === "string"
                ? body.actionHint
                : (typeof body.hint === "string" ? body.hint : null);
              const handleRowClick = async () => {
                if (!link) return;
                if (!n.readAt) await handleMarkRead(n.id);
                // PDF 等 /api/ 链接走新标签，避免当前页 1~2 秒无反馈卡住
                if (link.startsWith("/api/")) {
                  window.open(link, "_blank", "noopener");
                } else {
                  window.location.href = link;
                }
              };
              return (
                <div
                  key={n.id}
                  className={`flex items-start gap-4 px-6 py-4 ${n.readAt ? "" : "bg-muted/30"} ${link ? "cursor-pointer hover:bg-muted/50" : ""}`}
                  onClick={link ? handleRowClick : undefined}
                >
                  <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: n.readAt ? "transparent" : "hsl(var(--destructive))" }} />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-xs">
                        {TYPE_LABELS[n.type] ?? n.type}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {new Date(n.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
                      </span>
                    </div>
                    <div className="mt-1.5 text-sm font-medium">{n.title}</div>
                    {(courseName || modeLabel || remaining !== null) && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {courseName && <span>课程：{courseName}</span>}
                        {modeLabel && <span className="ml-3">形态：{modeLabel}</span>}
                        {remaining !== null && <span className="ml-3">剩余课时：{remaining}</span>}
                      </div>
                    )}
                    {hint && <div className="mt-1 text-xs text-primary">{hint} →</div>}
                  </div>
                  {!n.readAt && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(e) => { e.stopPropagation(); handleMarkRead(n.id); }}
                    >
                      标记已读
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {total > 0 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            共 {total} 条，第 {page} / {totalPages} 页
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              上一页
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              下一页
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
