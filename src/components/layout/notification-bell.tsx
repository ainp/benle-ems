"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

interface FetchResp {
  success: boolean;
  data: { items: NotificationItem[]; unreadCount: number };
}

/** 顶栏铃铛 — 每 60 秒轮询未读数，点击展开近 8 条预览 */
export function NotificationBell() {
  const [unreadCount, setUnreadCount] = useState(0);
  const [previews, setPreviews] = useState<NotificationItem[]>([]);
  const [open, setOpen] = useState(false);

  const fetchUnread = async () => {
    try {
      const r = await fetch("/api/notifications/unread-count", { cache: "no-store" });
      const d = await r.json();
      if (d?.success) setUnreadCount(d.data?.unreadCount ?? 0);
    } catch {
      // 网络异常静默
    }
  };

  const fetchPreviews = async () => {
    try {
      const r = await fetch("/api/notifications?page=1&pageSize=8", { cache: "no-store" });
      const d: FetchResp = await r.json();
      if (d?.success) {
        setPreviews(d.data.items);
        setUnreadCount(d.data.unreadCount);
      }
    } catch {
      // 静默
    }
  };

  useEffect(() => {
    fetchUnread();
    const timer = setInterval(fetchUnread, 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (open) fetchPreviews();
  }, [open]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative rounded-full" aria-label="通知">
          <Bell className="h-5 w-5" />
          {unreadCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium text-destructive-foreground">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b px-4 py-2">
          <div className="text-sm font-medium">站内消息</div>
          <Link
            href="/notifications"
            className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setOpen(false)}
          >
            查看全部
          </Link>
        </div>
        <div className="max-h-[420px] overflow-y-auto">
          {previews.length === 0 ? (
            <EmptyState size="sm" icon={Bell} title="暂无消息" />
          ) : (
            previews.map((n) => (
              <Link
                key={n.id}
                href="/notifications"
                onClick={() => setOpen(false)}
                className={`block border-b px-4 py-3 text-sm hover:bg-muted/50 ${n.readAt ? "" : "bg-muted/30"}`}
              >
                <div className="flex items-start gap-2">
                  {!n.readAt && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-destructive" />}
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 font-medium">{n.title}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {new Date(n.createdAt).toLocaleString("zh-CN")}
                    </div>
                  </div>
                </div>
              </Link>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
