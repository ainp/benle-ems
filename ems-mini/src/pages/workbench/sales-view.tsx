/**
 * 工作台 — 销售视角
 * 校英 SchoolIn 主功能卡 + 2 张占位 KPI 卡片（未跟进线索/今日新增 Lead）
 */

import { View, Text } from "@tarojs/components";
import Taro from "@tarojs/taro";

export default function SalesView() {
  const goSchoolIn = () => {
    Taro.navigateTo({ url: "/pages/schoolin/school-picker" });
  };
  const comingSoon = () => {
    Taro.showToast({ title: "该功能即将上线", icon: "none" });
  };

  return (
    <View className="sales-view">
      {/* 占位 KPI 双卡片 */}
      <View className="kpi-row">
        <View className="kpi-card" onClick={comingSoon}>
          <Text className="kpi-label">未跟进线索</Text>
          <Text className="kpi-value">—</Text>
          <Text className="kpi-hint">即将上线</Text>
        </View>
        <View className="kpi-card" onClick={comingSoon}>
          <Text className="kpi-label">今日新增 Lead</Text>
          <Text className="kpi-value">—</Text>
          <Text className="kpi-hint">即将上线</Text>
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
