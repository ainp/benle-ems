/**
 * 站内消息列表页
 * - GET /api/wechat/mini/notifications 拉列表 + 未读数
 * - PATCH /api/wechat/mini/notifications/:id/read 单条已读
 * - 点击卡片自动标记已读
 * - 下拉刷新 + 分页（暂只首屏 50 条，覆盖大多数场景）
 */

import { useState, useCallback } from "react";
import { View, Text, ScrollView } from "@tarojs/components";
import Taro, { useDidShow, usePullDownRefresh } from "@tarojs/taro";
import { request } from "../../utils/request";
import { refreshWorkbenchTab } from "../../utils/workbench";
import "./index.scss";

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

interface ListResp {
  items: NotificationItem[];
  unreadCount: number;
}

const TYPE_LABELS: Record<string, string> = {
  sales_low_balance: "课时告急（销售）",
  parent_renewal_urgent: "课时告急（续费）",
  weekly_report_ready: "经营周报",
  monthly_report_ready: "经营月报",
  yearly_report_ready: "经营年报",
};

const TYPE_BADGE_COLOR: Record<string, string> = {
  sales_low_balance: "#e67e22",
  parent_renewal_urgent: "#c0392b",
  weekly_report_ready: "#3498db",
  monthly_report_ready: "#0f766e",
  yearly_report_ready: "#b45309",
};

function formatTime(iso: string) {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${h}:${mi}`;
}

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [onlyUnread, setOnlyUnread] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: "1", pageSize: "50" });
    if (onlyUnread) params.set("onlyUnread", "true");
    const res = await request<ListResp>({
      url: `/api/wechat/mini/notifications?${params.toString()}`,
      method: "GET",
    });
    if (res.success && res.data) {
      setItems(res.data.items);
      setUnreadCount(res.data.unreadCount);
    }
    setLoading(false);
    Taro.stopPullDownRefresh();
  }, [onlyUnread]);

  useDidShow(() => { void load(); });
  usePullDownRefresh(() => { void load(); });

  const handleClickItem = async (n: NotificationItem) => {
    if (n.readAt) return; // 已读不重复请求
    // 乐观更新
    setItems((prev) => prev.map((it) => (it.id === n.id ? { ...it, readAt: new Date().toISOString() } : it)));
    setUnreadCount((c) => Math.max(0, c - 1));
    const res = await request({
      url: `/api/wechat/mini/notifications/${n.id}/read`,
      method: "PATCH",
    });
    if (!res.success) {
      // 回滚
      setItems((prev) => prev.map((it) => (it.id === n.id ? { ...it, readAt: null } : it)));
      setUnreadCount((c) => c + 1);
      Taro.showToast({ title: res.error?.message ?? "标记失败", icon: "none" });
      return;
    }
    // 刷新 tabBar 角标（badge 字段未变，但 tabBar 不显示 notificationUnread，这里调用是为了刷上下文）
    void refreshWorkbenchTab();
  };

  return (
    <View className="notifications-page">
      <View className="filter-bar">
        <View className="filter-stats">
          <Text className="stats-text">未读 {unreadCount} 条</Text>
        </View>
        <View
          className={`filter-toggle ${onlyUnread ? "active" : ""}`}
          onClick={() => setOnlyUnread((v) => !v)}
        >
          <Text>仅看未读</Text>
        </View>
      </View>

      {loading && items.length === 0 ? (
        <View className="empty-state"><Text>加载中...</Text></View>
      ) : items.length === 0 ? (
        <View className="empty-state">
          <Text className="empty-icon">📭</Text>
          <Text className="empty-text">{onlyUnread ? "暂无未读消息" : "暂无消息"}</Text>
        </View>
      ) : (
        <ScrollView scrollY className="notification-list">
          {items.map((n) => {
            const body = (n.body ?? {}) as Record<string, string | number>;
            const courseName = typeof body.courseName === "string" ? body.courseName : null;
            const modeLabel = typeof body.deliveryModeLabel === "string" ? body.deliveryModeLabel : null;
            const remaining = typeof body.remainingHours === "number" ? body.remainingHours : null;
            const actionHint = typeof body.actionHint === "string"
              ? body.actionHint
              : (typeof body.hint === "string" ? body.hint : null);
            return (
              <View
                key={n.id}
                className={`notification-card ${n.readAt ? "read" : "unread"}`}
                onClick={() => handleClickItem(n)}
              >
                <View className="card-top">
                  <Text className="card-badge" style={{ background: TYPE_BADGE_COLOR[n.type] ?? "#888" }}>
                    {TYPE_LABELS[n.type] ?? n.type}
                  </Text>
                  {!n.readAt && <View className="unread-dot" />}
                  <Text className="card-time">{formatTime(n.createdAt)}</Text>
                </View>
                <Text className="card-title">{n.title}</Text>
                {(courseName || modeLabel || remaining !== null) && (
                  <View className="card-meta">
                    {courseName && <Text className="meta-item">课程：{courseName}</Text>}
                    {modeLabel && <Text className="meta-item">形态：{modeLabel}</Text>}
                    {remaining !== null && <Text className="meta-item">剩余：{remaining} 课时</Text>}
                  </View>
                )}
                {actionHint && <Text className="card-action">{actionHint}</Text>}
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}
