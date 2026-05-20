"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import { useRouter, usePathname } from "next/navigation";
import { X, Home, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTabStore, getTabTitle, normalizeTabKey } from "@/hooks/use-tab-store";
import { cachedPageKeys, cachedPageStates, getLastRealHomePath } from "./tab-keep-alive";

/** Tab 栏组件：显示已打开的标签页，支持右键菜单 */
export function TabBar() {
  const router = useRouter();
  const pathname = usePathname();
  const { tabs, activeKey, openTab, closeTab, setActive } = useTabStore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // 路由变化时自动注册 Tab（首页族 /home/{role} 归一化到 "/" 复用单一不可关闭首页 tab）
  useEffect(() => {
    const key = normalizeTabKey(pathname);
    openTab(key, getTabTitle(key));
  }, [pathname, openTab]);

  // 滚动状态检测
  const checkScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 0);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  useEffect(() => {
    checkScroll();
    const el = scrollRef.current;
    if (!el) return;
    el.addEventListener("scroll", checkScroll);
    const ro = new ResizeObserver(checkScroll);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", checkScroll); ro.disconnect(); };
  }, [checkScroll, tabs.length]);

  function handleClick(key: string) {
    if (key !== activeKey) {
      setActive(key);
      // 已缓存页面：恢复 history state + 派发 popstate 让 Next.js 同步更新路由上下文
      // 首页 tab key="/" 但 URL 需还原为最近真实 home 路径，避免再触发 / → /home/{role} redirect 闪烁
      if (cachedPageKeys.has(key)) {
        const savedState = cachedPageStates.get(key);
        const targetUrl = key === "/" ? getLastRealHomePath() : key;
        window.history.replaceState(savedState ?? null, "", targetUrl);
        window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
      } else {
        router.push(key);
      }
    }
  }

  function handleClose(e: React.MouseEvent, key: string) {
    e.stopPropagation();
    const { tabs: currentTabs, activeKey: curActive } = useTabStore.getState();
    closeTab(key);
    // 如果关闭的是当前 Tab，导航到新的活跃 Tab
    if (curActive === key) {
      const remaining = currentTabs.filter((t) => t.key !== key);
      const oldIdx = currentTabs.findIndex((t) => t.key === key);
      const next = remaining[Math.min(oldIdx, remaining.length - 1)];
      if (next) {
        if (cachedPageKeys.has(next.key)) {
          const savedState = cachedPageStates.get(next.key);
          const targetUrl = next.key === "/" ? getLastRealHomePath() : next.key;
          window.history.replaceState(savedState ?? null, "", targetUrl);
          window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
        } else {
          router.push(next.key);
        }
      }
    }
  }

  function scroll(dir: "left" | "right") {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: dir === "left" ? -200 : 200, behavior: "smooth" });
  }

  return (
    <div className="flex h-9 items-center border-b bg-muted/30 px-1 gap-0.5">
      {/* 左滚动按钮 */}
      {canScrollLeft && (
        <button onClick={() => scroll("left")} className="shrink-0 p-0.5 hover:bg-accent rounded">
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Tab 列表（水平滚动） */}
      <div ref={scrollRef} className="flex-1 flex items-center gap-0.5 overflow-x-hidden min-w-0">
        {tabs.map((tab) => (
          <TabItem key={tab.key} tab={tab} isActive={tab.key === activeKey}
            onClick={() => handleClick(tab.key)}
            onClose={(e) => handleClose(e, tab.key)} />
        ))}
      </div>

      {/* 右滚动按钮 */}
      {canScrollRight && (
        <button onClick={() => scroll("right")} className="shrink-0 p-0.5 hover:bg-accent rounded">
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/** 单个 Tab 项（含右键菜单） */
function TabItem({ tab, isActive, onClick, onClose }: {
  tab: { key: string; title: string; closable: boolean };
  isActive: boolean;
  onClick: () => void;
  onClose: (e: React.MouseEvent) => void;
}) {
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    setCtxMenu({ x: e.clientX, y: e.clientY });
  }

  return (
    <>
      <button
        onClick={onClick}
        onContextMenu={handleContextMenu}
        onMouseDown={(e) => { if (e.button === 1 && tab.closable) onClose(e); }}
        className={cn(
          "flex items-center gap-1 px-2.5 h-7 rounded-sm text-xs whitespace-nowrap shrink-0 transition-colors",
          "hover:bg-accent",
          isActive ? "bg-background shadow-sm font-medium" : "text-muted-foreground"
        )}
      >
        {tab.key === "/" && <Home className="h-3 w-3" />}
        {tab.title}
        {tab.closable && (
          <span onClick={onClose}
            className="ml-0.5 rounded-sm hover:bg-muted-foreground/20 p-0.5 -mr-1">
            <X className="h-3 w-3" />
          </span>
        )}
      </button>
      {ctxMenu && (
        <TabContextMenu x={ctxMenu.x} y={ctxMenu.y} tabKey={tab.key}
          closable={tab.closable} onClose={() => setCtxMenu(null)} />
      )}
    </>
  );
}

/** 右键上下文菜单 */
function TabContextMenu({ x, y, tabKey, closable, onClose }: {
  x: number; y: number; tabKey: string; closable: boolean; onClose: () => void;
}) {
  const router = useRouter();
  const { closeTab, closeOthers, closeRight, closeAll } = useTabStore();

  useEffect(() => {
    const handler = () => onClose();
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [onClose]);

  function act(fn: () => void) {
    fn();
    onClose();
    // 导航到当前活跃 Tab
    const { activeKey } = useTabStore.getState();
    if (cachedPageKeys.has(activeKey)) {
      const savedState = cachedPageStates.get(activeKey);
      const targetUrl = activeKey === "/" ? getLastRealHomePath() : activeKey;
      window.history.replaceState(savedState ?? null, "", targetUrl);
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    } else {
      router.push(activeKey);
    }
  }

  return (
    <div className="fixed z-50 bg-popover border rounded-md shadow-md py-1 text-sm min-w-[120px]"
      style={{ left: x, top: y }}>
      {closable && (
        <button className="w-full px-3 py-1.5 text-left hover:bg-accent"
          onClick={() => act(() => closeTab(tabKey))}>关闭</button>
      )}
      <button className="w-full px-3 py-1.5 text-left hover:bg-accent"
        onClick={() => act(() => closeOthers(tabKey))}>关闭其他</button>
      <button className="w-full px-3 py-1.5 text-left hover:bg-accent"
        onClick={() => act(() => closeRight(tabKey))}>关闭右侧</button>
      <button className="w-full px-3 py-1.5 text-left hover:bg-accent"
        onClick={() => act(() => closeAll())}>关闭全部</button>
    </div>
  );
}
