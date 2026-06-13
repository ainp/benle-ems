import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * 列表「选中态」统一样式（master-detail 单选行）。
 * 三层信号：浅青绿底 + 加粗深青绿字 + 左缘品牌指示竖条。
 * 不抢右侧内容区视觉，但一眼可辨；与侧栏主导航的实底重色刻意区分。
 *
 * 用法：元素 base 须含 `relative`（指示条用 before 伪元素绝对定位），例如
 *   cn("relative block w-full rounded-md px-2 py-1.5 ...", selected ? SELECTED_ITEM_CLASS : "hover:bg-accent/50")
 */
export const SELECTED_ITEM_CLASS =
  "bg-accent font-semibold text-accent-foreground " +
  "before:absolute before:left-0 before:top-1/2 before:h-5 before:w-1 " +
  "before:-translate-y-1/2 before:rounded-r-full before:bg-primary before:content-['']";
