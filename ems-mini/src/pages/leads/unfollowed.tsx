import { useState } from "react";
import { View, Text, ScrollView } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";
import type { LeadCardData } from "../../utils/leads";
import { LeadCard } from "./lead-card";
import "./leads.scss";

type UnfollowedType = "all" | "overdueFirstTouch" | "overdueFollowUp" | "explicitUntouched";

interface BoardCounts {
  unfollowedTotal: number;
  unfollowedByType: {
    overdueFirstTouch: number;
    overdueFollowUp: number;
    explicitUntouched: number;
  };
  newLeadsToday: number;
}

const TYPE_OPTIONS: { value: UnfollowedType; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "overdueFirstTouch", label: "超时未首触" },
  { value: "overdueFollowUp", label: "逾期未续触" },
  { value: "explicitUntouched", label: "待跟进" },
];

export default function UnfollowedPage() {
  const [type, setType] = useState<UnfollowedType>("all");
  const [items, setItems] = useState<LeadCardData[]>([]);
  const [counts, setCounts] = useState<BoardCounts | null>(null);
  const [loading, setLoading] = useState(true);

  async function load(t: UnfollowedType) {
    setLoading(true);
    const [listRes, countsRes] = await Promise.all([
      request<LeadCardData[]>({
        url: `/api/wechat/mini/leads/unfollowed?type=${t}&page=1&pageSize=50`,
      }),
      request<BoardCounts>({ url: "/api/wechat/mini/leads/board/counts" }),
    ]);
    if (listRes.success && listRes.data) setItems(listRes.data);
    if (countsRes.success && countsRes.data) setCounts(countsRes.data);
    setLoading(false);
  }

  useDidShow(() => {
    void load(type);
  });

  function switchType(t: UnfollowedType) {
    setType(t);
    void load(t);
  }

  function getTypeCount(t: UnfollowedType): number | undefined {
    if (!counts) return undefined;
    if (t === "all") return counts.unfollowedTotal;
    return counts.unfollowedByType[t];
  }

  return (
    <View className="leads-page">
      <View className="segmented">
        {TYPE_OPTIONS.map((opt) => {
          const cnt = getTypeCount(opt.value);
          return (
            <View
              key={opt.value}
              className={`segmented-item ${type === opt.value ? "active" : ""}`}
              onClick={() => switchType(opt.value)}
            >
              {opt.label}
              {cnt !== undefined && <Text className="segmented-count">({cnt})</Text>}
            </View>
          );
        })}
      </View>

      <ScrollView scrollY className="leads-scroll">
        {loading && <View className="loading-text">加载中...</View>}
        {!loading && items.length === 0 && (
          <View className="empty-state">
            <Text className="empty-icon">🎉</Text>
            <Text className="empty-text">没有需要跟进的线索</Text>
          </View>
        )}
        {!loading && items.map((lead) => <LeadCard key={lead.id} lead={lead} mode="unfollowed" />)}
      </ScrollView>
    </View>
  );
}
