"use client";

import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark" | "system";

const STORAGE_KEY = "theme";

function prefersDark(): boolean {
  return typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** 解析最终生效的明暗（system 跟随系统）。 */
function resolve(t: Theme): "light" | "dark" {
  return t === "system" ? (prefersDark() ? "dark" : "light") : t;
}

/**
 * 轻量主题管理（零依赖，不引 next-themes）。
 * 首屏防闪烁由 layout.tsx 的内联脚本负责；本 hook 负责运行时切换与持久化。
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>("system");
  const [resolved, setResolved] = useState<"light" | "dark">("light");

  // 挂载后读取已存储偏好（SSR 阶段保持默认，交由内联脚本处理）
  useEffect(() => {
    const stored = (localStorage.getItem(STORAGE_KEY) as Theme | null) || "system";
    setTheme(stored);
    setResolved(resolve(stored));
  }, []);

  // system 模式下跟随系统切换
  useEffect(() => {
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const r = mq.matches ? "dark" : "light";
      document.documentElement.classList.toggle("dark", r === "dark");
      setResolved(r);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);

  const apply = useCallback((t: Theme) => {
    localStorage.setItem(STORAGE_KEY, t);
    setTheme(t);
    const r = resolve(t);
    document.documentElement.classList.toggle("dark", r === "dark");
    setResolved(r);
  }, []);

  const toggle = useCallback(() => {
    apply(resolved === "dark" ? "light" : "dark");
  }, [apply, resolved]);

  return { theme, resolved, setTheme: apply, toggle };
}
