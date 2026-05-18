/**
 * 工作台首屏 — 根据角色 switch 渲染
 * - parent: 孩子 chip + 作业列表
 * - approver: 待审批列表
 * - teacher: 班级 picker + 作业列表
 * - sales/finance/default: 占位
 */

import { useState, useCallback } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { useDidShow, usePullDownRefresh } from "@tarojs/taro";
import { authReady, getToken } from "../../utils/auth";
import {
  refreshWorkbenchTab,
  getCachedWorkbench,
  ROLE_BADGE_LABEL,
  type WorkbenchContext,
} from "../../utils/workbench";
import ParentView from "./parent-view";
import TeacherView from "./teacher-view";
import ApproverView from "./approver-view";
import SalesView from "./sales-view";
import ReportKpiSection from "./report-kpi-section";
import "./index.scss";

export default function WorkbenchPage() {
  const [ctx, setCtx] = useState<WorkbenchContext | null>(getCachedWorkbench());
  const [loading, setLoading] = useState(!ctx);

  const refresh = useCallback(async () => {
    await authReady;
    if (!getToken()) {
      Taro.redirectTo({ url: "/pages/login/index" });
      return;
    }
    const next = await refreshWorkbenchTab();
    if (next) setCtx(next);
    setLoading(false);
    Taro.stopPullDownRefresh();
  }, []);

  useDidShow(() => { void refresh(); });
  usePullDownRefresh(() => { void refresh(); });

  if (loading || !ctx) {
    return (
      <View className="workbench-page">
        <View className="empty-state"><Text>加载中...</Text></View>
      </View>
    );
  }

  const goNotifications = () => {
    Taro.navigateTo({ url: "/pages/notifications/index" });
  };

  return (
    <View className="workbench-page">
      <View className="page-header">
        <View className="header-left">
          <Text className="page-title">{ctx.tabLabel}</Text>
          <Text className="role-badge">{ROLE_BADGE_LABEL[ctx.workbench]}</Text>
        </View>
        {ctx.campusNames.length > 0 && (
          <Text className="header-campus">{ctx.campusNames.join(" · ")}</Text>
        )}
      </View>

      {ctx.notificationUnread > 0 && (
        <View className="notification-banner" onClick={goNotifications}>
          <View className="notification-banner-icon">🔔</View>
          <View className="notification-banner-text">
            <Text className="notification-banner-title">您有 {ctx.notificationUnread} 条未读消息</Text>
            <Text className="notification-banner-desc">点击查看课时告急 / 续费提醒等通知</Text>
          </View>
          <Text className="notification-banner-arrow">›</Text>
        </View>
      )}

      {/* 全局报表 KPI（sales/teacher/finance/default 各角色对应一组；parent/approver 不渲染） */}
      {ctx.workbench !== "parent" && ctx.workbench !== "approver" && <ReportKpiSection />}

      {ctx.workbench === "parent" && <ParentView ctx={ctx} />}
      {ctx.workbench === "approver" && <ApproverView />}
      {ctx.workbench === "teacher" && <TeacherView />}
      {ctx.workbench === "sales" && <SalesView />}

      {(ctx.workbench === "finance" || ctx.workbench === "default") && (
        <View className="empty-state">
          <Text className="empty-icon">📊</Text>
          <Text className="empty-text">报表 KPI 已展示在上方</Text>
          <Text className="empty-hint">完整报表请在 PC 端访问 /reports</Text>
        </View>
      )}
    </View>
  );
}
