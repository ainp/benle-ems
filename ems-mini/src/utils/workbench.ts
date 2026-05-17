/**
 * 工作台上下文管理
 * 启动 / 切换 tab / 角色变化时，统一通过 refreshWorkbenchTab：
 * - 调 GET /api/wechat/mini/me/workbench
 * - 用 Taro.setTabBarItem 改第一个 tab 文案
 * - 用 setTabBarBadge / removeTabBarBadge 设置角标
 * - 缓存返回上下文到全局，供 pages/workbench 渲染
 */

import Taro from "@tarojs/taro";
import { request } from "./request";

export type WorkbenchRole =
  | "parent"
  | "approver"
  | "teacher"
  | "finance"
  | "sales"
  | "default";

export interface WorkbenchContext {
  workbench: WorkbenchRole;
  tabLabel: string;
  badge: number;
  /** 站内消息未读数（家长走 memberUserId、员工走 userId；独立于业务 badge） */
  notificationUnread: number;
  campusNames: string[];
  studentList?: { id: string; name: string; campusName: string | null }[];
}

/** 角色徽章文案（顶部"工作台 [家长]"那种小标签；与后端 tabLabel 是不同维度） */
export const ROLE_BADGE_LABEL: Record<WorkbenchRole, string> = {
  parent: "家长",
  approver: "审批人",
  teacher: "教师",
  finance: "财务",
  sales: "销售",
  default: "员工",
};

const CACHE_KEY = "ems_workbench_ctx";

export function getCachedWorkbench(): WorkbenchContext | null {
  const raw = Taro.getStorageSync(CACHE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as WorkbenchContext;
  } catch {
    return null;
  }
}

function setCachedWorkbench(ctx: WorkbenchContext) {
  Taro.setStorageSync(CACHE_KEY, JSON.stringify(ctx));
}

export function clearCachedWorkbench() {
  Taro.removeStorageSync(CACHE_KEY);
}

/**
 * 刷新工作台 tab 文案 + 角标
 * 返回最新上下文（失败时返回 null）
 */
export async function refreshWorkbenchTab(): Promise<WorkbenchContext | null> {
  const res = await request<WorkbenchContext>({
    url: "/api/wechat/mini/me/workbench",
    method: "GET",
  });
  if (!res.success || !res.data) {
    return null;
  }
  const ctx = res.data;
  setCachedWorkbench(ctx);

  // setTabBarItem 在登录页/未进入 tabBar 页面时会报错，吞掉 reject
  try {
    await Taro.setTabBarItem({ index: 0, text: ctx.tabLabel });
  } catch {
    // ignore：登录页未挂载 tabBar 时调用会失败
  }
  try {
    if (ctx.badge > 0) {
      await Taro.setTabBarBadge({ index: 0, text: String(ctx.badge) });
    } else {
      await Taro.removeTabBarBadge({ index: 0 });
    }
  } catch {
    // ignore
  }

  return ctx;
}
