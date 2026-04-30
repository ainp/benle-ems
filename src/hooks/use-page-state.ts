"use client";

import { create } from "zustand";

/**
 * 通用页面状态存储（内存级）。
 * 用途：Tab 切换导致组件卸载/重载时，保留分页、搜索、筛选等状态。
 * 每个页面使用 pathname 作为 key 存取状态。
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PageState = Record<string, any>;

interface PageStateStore {
  states: Record<string, PageState>;
  save: (key: string, state: PageState) => void;
  get: (key: string) => PageState | undefined;
  clear: (key: string) => void;
}

export const usePageStateStore = create<PageStateStore>((set, get) => ({
  states: {},
  save: (key, state) =>
    set((s) => ({ states: { ...s.states, [key]: state } })),
  get: (key) => get().states[key],
  clear: (key) =>
    set((s) => {
      const { [key]: _, ...rest } = s.states;
      return { states: rest };
    }),
}));

/**
 * 获取页面的初始状态值。
 * 如果 store 中有缓存值则用缓存，否则用默认值。
 */
export function getPageState<T>(pageKey: string, field: string, defaultValue: T): T {
  const cached = usePageStateStore.getState().get(pageKey);
  if (cached && field in cached) return cached[field] as T;
  return defaultValue;
}
