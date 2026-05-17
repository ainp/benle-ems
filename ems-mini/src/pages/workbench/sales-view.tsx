/**
 * 工作台 — 销售视角
 * 看板 KPI（未跟进线索 / 今日新增 Lead）+ 校英 SchoolIn 主功能卡
 */

import { View, Text } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useEffect, useState } from "react";
import { request } from "../../utils/request";

interface BoardCounts {
  unfollowedTotal: number;
  unfollowedByType: {
    overdueFirstTouch: number;
    overdueFollowUp: number;
    explicitUntouched: number;
  };
  newLeadsToday: number;
}

export default function SalesView() {
  const [counts, setCounts] = useState<BoardCounts | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadCounts() {
    setLoading(true);
    const res = await request<BoardCounts>({
      url: "/api/wechat/mini/leads/board/counts",
      method: "GET",
    });
    if (res.success && res.data) setCounts(res.data);
    setLoading(false);
  }

  useEffect(() => {
    loadCounts();
  }, []);

  // 每次切回 tab 自动刷新（数字会变）
  useDidShow(() => {
    loadCounts();
  });

  const goUnfollowed = () => {
    Taro.navigateTo({ url: "/pages/leads/unfollowed" });
  };
  const goToday = () => {
    Taro.navigateTo({ url: "/pages/leads/today" });
  };
  const goSchoolIn = () => {
    Taro.navigateTo({ url: "/pages/schoolin/school-picker" });
  };

  return (
    <View className="sales-view">
      {/* KPI 双卡片 */}
      <View className="kpi-row">
        <View className="kpi-card kpi-card-warn" onClick={goUnfollowed}>
          <Text className="kpi-label">未跟进线索</Text>
          <Text className="kpi-value">{loading ? "…" : counts?.unfollowedTotal ?? 0}</Text>
          <Text className="kpi-hint">点击查看 ›</Text>
        </View>
        <View className="kpi-card kpi-card-primary" onClick={goToday}>
          <Text className="kpi-label">今日新增 Lead</Text>
          <Text className="kpi-value">{loading ? "…" : counts?.newLeadsToday ?? 0}</Text>
          <Text className="kpi-hint">点击查看 ›</Text>
        </View>
      </View>

      {/* 校英主功能卡 */}
      <View className="schoolin-card" onClick={goSchoolIn}>
        <View className="schoolin-card-icon">🌐</View>
        <View className="schoolin-card-text">
          <Text className="schoolin-card-title">校英 SchoolIn</Text>
          <Text className="schoolin-card-desc">通过同校同班关系拓客</Text>
        </View>
        <Text className="schoolin-card-arrow">›</Text>
      </View>
    </View>
  );
}
