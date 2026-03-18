"use client";

import { useRef } from "react";
import { usePathname } from "next/navigation";
import { useTabStore } from "@/hooks/use-tab-store";

/**
 * KeepAlive 容器：缓存所有已打开 Tab 的页面内容。
 * 活跃 Tab 显示（block），非活跃 Tab 隐藏（hidden）但保持挂载。
 * React 通过稳定 key 保持每个页面的组件状态不丢失。
 */
export function TabKeepAlive({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { tabs, activeKey } = useTabStore();
  const cachedPages = useRef(new Map<string, React.ReactNode>());

  // 缓存当前路由的 children
  cachedPages.current.set(pathname, children);

  // 清理已关闭 Tab 的缓存
  const tabKeys = new Set(tabs.map((t) => t.key));
  for (const key of cachedPages.current.keys()) {
    if (!tabKeys.has(key)) {
      cachedPages.current.delete(key);
    }
  }

  return (
    <>
      {Array.from(cachedPages.current.entries()).map(([key, node]) => (
        <div
          key={key}
          className={key === activeKey ? "block" : "hidden"}
          style={{ height: "100%", overflow: "auto", padding: "1.5rem" }}
        >
          {node}
        </div>
      ))}
    </>
  );
}
