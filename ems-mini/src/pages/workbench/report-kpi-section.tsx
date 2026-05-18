/**
 * 工作台报表 KPI 全局区块（共享给 sales / teacher / finance / default 视图）
 * 调 GET /api/wechat/mini/me/report-kpi 一次性拿当前角色对应 KPI
 */

import { useEffect, useState } from "react";
import { View, Text } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import { request } from "../../utils/request";

interface SalesKpi {
  unfollowedTotal: number;
  newLeadsToday: number;
  visitsToday: number;
  visitsThisMonth: number;
  monthRevenue: { newCount: number; newAmount: number; renewCount: number; renewAmount: number };
}

interface TeacherKpi {
  todaySchedulesTotal: number;
  todaySchedulesDone: number;
  weekSchedulesTotal: number;
  pendingHomeworkCount: number;
}

interface FinanceKpi {
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  inFlightCount: number;
}

type Resp =
  | { kind: "sales"; kpi: SalesKpi }
  | { kind: "teacher"; kpi: TeacherKpi }
  | { kind: "finance"; kpi: FinanceKpi }
  | { kind: null };

const yuan = (cents: number) => `¥${Math.round(cents / 100).toLocaleString("zh-CN")}`;

export default function ReportKpiSection() {
  const [data, setData] = useState<Resp | null>(null);
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const r = await request<Resp>({ url: "/api/wechat/mini/me/report-kpi" });
    if (r.success && r.data) setData(r.data);
    setLoaded(true);
  }

  useEffect(() => { void load(); }, []);
  useDidShow(() => { void load(); });

  if (!loaded || !data || data.kind === null) return null;

  if (data.kind === "sales") {
    const k = data.kpi;
    const monthTotal = k.monthRevenue.newAmount + k.monthRevenue.renewAmount;
    return (
      <View className="kpi-row">
        <View className="kpi-card">
          <Text className="kpi-label">今日到访</Text>
          <Text className="kpi-value">{k.visitsToday}</Text>
          <Text className="kpi-hint">本月 {k.visitsThisMonth}</Text>
        </View>
        <View className="kpi-card kpi-card-primary">
          <Text className="kpi-label">本月业绩</Text>
          <Text className="kpi-value">{yuan(monthTotal)}</Text>
          <Text className="kpi-hint">招{k.monthRevenue.newCount} 续{k.monthRevenue.renewCount}</Text>
        </View>
      </View>
    );
  }

  if (data.kind === "teacher") {
    const k = data.kpi;
    return (
      <View className="kpi-row">
        <View className="kpi-card">
          <Text className="kpi-label">今日点名</Text>
          <Text className="kpi-value">{k.todaySchedulesDone}/{k.todaySchedulesTotal}</Text>
          <Text className="kpi-hint">{k.todaySchedulesTotal > 0 ? `${Math.round(k.todaySchedulesDone / k.todaySchedulesTotal * 100)}%` : "无课"}</Text>
        </View>
        <View className="kpi-card">
          <Text className="kpi-label">本周课次</Text>
          <Text className="kpi-value">{k.weekSchedulesTotal}</Text>
        </View>
        <View className="kpi-card kpi-card-warn">
          <Text className="kpi-label">待批作业</Text>
          <Text className="kpi-value">{k.pendingHomeworkCount}</Text>
        </View>
      </View>
    );
  }

  if (data.kind === "finance") {
    const k = data.kpi;
    return (
      <View className="kpi-row">
        <View className="kpi-card kpi-card-primary">
          <Text className="kpi-label">今日到账</Text>
          <Text className="kpi-value">{yuan(k.reconciledRevenue)}</Text>
          <Text className="kpi-hint">{k.reconciledCount} 单</Text>
        </View>
        <View className="kpi-card kpi-card-warn">
          <Text className="kpi-label">在途资金</Text>
          <Text className="kpi-value">{yuan(k.inFlightAmount)}</Text>
          <Text className="kpi-hint">{k.inFlightCount} 单待对账</Text>
        </View>
      </View>
    );
  }

  return null;
}
