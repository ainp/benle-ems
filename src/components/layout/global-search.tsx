"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * GlobalSearch（M4 重构）：
 * 改为「触发按钮 + Cmd+K 提示」。实际搜索 UI 由 CommandPaletteProvider 注入的
 * CommandPalette 渲染（受全局 ⌘K / Ctrl+K 唤起）。
 *
 * 点击按钮 → 调用 window.__openCommandPalette()（由 CommandPaletteProvider 暴露）。
 */
export function GlobalSearch() {
  // 仅用于客户端判断 ⌘ vs Ctrl 提示
  const [isMac, setIsMac] = useState(false);
  useEffect(() => {
    setIsMac(typeof navigator !== "undefined" && /Mac/i.test(navigator.platform));
  }, []);

  function openPalette() {
    const fn = (window as unknown as { __openCommandPalette?: () => void }).__openCommandPalette;
    if (fn) fn();
  }

  return (
    <Button
      variant="outline"
      onClick={openPalette}
      className="relative h-9 w-full max-w-sm justify-start text-sm text-muted-foreground"
      aria-label="全局搜索（⌘K）"
    >
      <Search className="mr-2 h-4 w-4" />
      <span className="flex-1 text-left">搜索学生、订单、班级…</span>
      <kbd className="pointer-events-none ml-3 hidden h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium opacity-100 sm:inline-flex">
        <span className="text-xs">{isMac ? "⌘" : "Ctrl"}</span>K
      </kbd>
    </Button>
  );
}
