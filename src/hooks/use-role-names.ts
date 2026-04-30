"use client";

import { create } from "zustand";

/**
 * 全局角色名称缓存
 *
 * 使用场景：业务模块需要按 code 显示用户友好的角色名（如 "课程顾问"），
 * 但管理员可能在系统设置里改名为 "销售顾问"。此 store 让所有页面动态读取最新名称。
 *
 * 行为：
 * - app 启动时由 RoleNamesProvider 拉一次
 * - 角色编辑保存后调 refresh() 重新拉
 * - 未加载时返回 fallback 默认中文名（避免闪烁空字符串）
 */

export type RoleCode =
  | "super_admin"
  | "campus_admin"
  | "sales"
  | "teacher"
  | "receptionist"
  | "finance";

const FALLBACK: Record<RoleCode, string> = {
  super_admin: "超级管理员",
  campus_admin: "校区管理员",
  sales: "课程顾问",
  teacher: "教师",
  receptionist: "前台",
  finance: "财务",
};

interface RoleNamesState {
  loaded: boolean;
  /** code → display name */
  map: Record<string, string>;
  refresh: () => Promise<void>;
}

export const useRoleNamesStore = create<RoleNamesState>((set) => ({
  loaded: false,
  map: { ...FALLBACK },
  refresh: async () => {
    try {
      const res = await fetch("/api/roles", { cache: "no-store" });
      const j = await res.json();
      if (j.success && Array.isArray(j.data)) {
        const m: Record<string, string> = {};
        for (const r of j.data as { code: string; name: string }[]) {
          m[r.code] = r.name;
        }
        set({ map: { ...FALLBACK, ...m }, loaded: true });
      }
    } catch {
      // 静默失败，回退到 FALLBACK
    }
  },
}));

/** Hook：按 code 获取角色显示名 */
export function useRoleName(code: RoleCode): string {
  return useRoleNamesStore((s) => s.map[code] ?? FALLBACK[code]);
}

/** 多个 code 一次性获取 */
export function useRoleNames(codes: RoleCode[]): string[] {
  const map = useRoleNamesStore((s) => s.map);
  return codes.map((c) => map[c] ?? FALLBACK[c]);
}
