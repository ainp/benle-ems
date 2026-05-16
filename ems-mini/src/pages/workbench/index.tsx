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

      {ctx.workbench === "parent" && <ParentView ctx={ctx} />}
      {ctx.workbench === "approver" && <ApproverView />}
      {ctx.workbench === "teacher" && <TeacherView />}
      {ctx.workbench === "sales" && <SalesView />}

      {(ctx.workbench === "finance" || ctx.workbench === "default") && (
        <View className="empty-state">
          <Text className="empty-icon">🛠</Text>
          <Text className="empty-text">业务功能开发中</Text>
          <Text className="empty-hint">敬请期待，先去"设置"看看吧</Text>
        </View>
      )}
    </View>
  );
}
