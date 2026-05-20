"use client";

import { Suspense, useRef, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useTabStore, normalizeTabKey, isHomeRoute } from "@/hooks/use-tab-store";

/** 已缓存页面 key 集合，供 TabBar 判断是否需要完整导航。key 已经过 normalizeTabKey 归一化。 */
export const cachedPageKeys = new Set<string>();

/** 缓存每个 tab key 首次访问时的 history.state，供 Tab 切换时恢复。 */
export const cachedPageStates = new Map<string, unknown>();

/** 记录最近一次访问的真实首页 URL（如 /home/admin），用于点击 "/" tab 时还原 URL 避免触发 redirect 闪烁 */
let lastRealHomePath = "/";
export function getLastRealHomePath(): string {
  return lastRealHomePath;
}

/**
 * 抛出永不 resolve 的 Promise，使 Suspense 子树挂起。
 * React 保留挂起 fiber 的 hooks 状态，且不响应 context 变化。
 */
function Suspender(): React.ReactNode {
  throw new Promise(() => {});
}

/**
 * 冻结包装器：freeze=true 时，通过 Suspense 挂起子树，
 * 阻止 Next.js 路由 context 传播（InnerLayoutRouter 不会更新），
 * 同时 React 保留 fiber state（useState 等）。
 * freeze=false 时恢复渲染，组件状态完好无损。
 */
function Freeze({ freeze, children }: { freeze: boolean; children: React.ReactNode }) {
  return (
    <Suspense fallback={<div style={{ display: "none" }} />}>
      {freeze && <Suspender />}
      {children}
    </Suspense>
  );
}

/**
 * KeepAlive 容器：基于 Suspense Freeze 模式缓存 Tab 页面。
 *
 * 机制：
 * 1. 首次访问页面时缓存 children（含 Next.js InnerLayoutRouter）
 * 2. 切换到其他 Tab 时，非活跃页面通过 Freeze 挂起 → React 保留 fiber 状态
 * 3. 切换回来时取消挂起 → 组件恢复渲染，InnerLayoutRouter 读取当前路由 context
 *    渲染对应页面，React 将新渲染与旧 fiber 对账 → 保留 useState 等状态
 */
export function TabKeepAlive({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const cacheKey = normalizeTabKey(pathname);
  const { tabs, activeKey } = useTabStore();
  const cachedPages = useRef(new Map<string, React.ReactNode>());

  // 同步记录最近一次真实首页 URL，用于 handleClick("/") 还原 URL 防 redirect 闪烁
  if (isHomeRoute(pathname) && pathname !== "/") {
    lastRealHomePath = pathname;
  }

  // 仅首次访问时缓存 children（按归一化 key，首页族 6 路由共享同一缓存槽位）
  if (!cachedPages.current.has(cacheKey)) {
    cachedPages.current.set(cacheKey, children);
    cachedPageKeys.add(cacheKey);
  }

  // 清理已关闭 Tab 的缓存
  const tabKeys = new Set(tabs.map((t) => t.key));
  for (const key of cachedPages.current.keys()) {
    if (!tabKeys.has(key)) {
      cachedPages.current.delete(key);
      cachedPageKeys.delete(key);
    }
  }

  // 保存每个 tab key 的 history.state，用于 Tab 切换时恢复 Next.js 路由上下文
  useEffect(() => {
    cachedPageStates.set(cacheKey, window.history.state);
  }, [cacheKey]);

  // KeepAlive 防护：清除 Radix Dialog 残留的 body pointer-events: none
  useEffect(() => {
    if (document.body.style.pointerEvents === "none") {
      document.body.style.pointerEvents = "";
    }
  }, [activeKey]);

  return (
    <>
      {Array.from(cachedPages.current.entries()).map(([key, node]) => (
        <Freeze key={key} freeze={key !== activeKey}>
          <div
            className={key === activeKey ? "block" : "hidden"}
            style={{ height: "100%", overflow: "auto", padding: "1.5rem" }}
          >
            {node}
          </div>
        </Freeze>
      ))}
    </>
  );
}
