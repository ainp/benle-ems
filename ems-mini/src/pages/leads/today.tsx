import { useState } from "react";
import { View, Text, ScrollView } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";
import type { LeadCardData } from "../../utils/leads";
import { LeadCard } from "./lead-card";
import "./leads.scss";

export default function TodayPage() {
  const [items, setItems] = useState<LeadCardData[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    const res = await request<LeadCardData[]>({
      url: "/api/wechat/mini/leads/today?page=1&pageSize=50",
    });
    if (res.success && res.data) setItems(res.data);
    setLoading(false);
  }

  useDidShow(() => {
    void load();
  });

  return (
    <View className="leads-page">
      <ScrollView scrollY className="leads-scroll">
        {loading && <View className="loading-text">加载中...</View>}
        {!loading && items.length === 0 && (
          <View className="empty-state">
            <Text className="empty-icon">🌱</Text>
            <Text className="empty-text">今天还没有新线索</Text>
          </View>
        )}
        {!loading && items.map((lead) => <LeadCard key={lead.id} lead={lead} mode="today" />)}
      </ScrollView>
    </View>
  );
}
