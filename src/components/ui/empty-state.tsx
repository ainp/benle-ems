import * as React from "react";
import { type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * EmptyState —— 列表/卡片/表格「空状态」的统一来源。
 * 设计原则（克制）：仅用 muted/foreground 语义令牌（零硬编码色，自动跟品牌），
 * 图标置于柔和圆底中；title 必填，description/action 可选。
 * onboarding 折进此处——传入 action（CTA 按钮）即"你还没有X,点此创建第一个"的引导。
 *
 *   <EmptyState icon={ShoppingCart} title="暂无订单"
 *     description="本校区还没有订单，去创建第一笔吧"
 *     action={<Button onClick={...}>新建订单</Button>} />
 *
 * size: 'default' 整页空态（py-16）/ 'sm' 卡内或表格行内空态（py-10）。
 * 入场动效：复用全局 `animate-fade-up`（opacity + translateY，GPU 友好，
 * prefers-reduced-motion 自动禁用）；可经 `animated={false}` 关闭。
 */
export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  size?: "default" | "sm";
  /** 关闭入场动效（默认开启）。 */
  animated?: boolean;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  size = "default",
  animated = true,
  className,
  ...props
}: EmptyStateProps) {
  const sm = size === "sm";
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        sm ? "py-10 px-4" : "py-16 px-6",
        animated && "animate-fade-up",
        className
      )}
      {...props}
    >
      {Icon && (
        <div
          className={cn(
            "flex items-center justify-center rounded-full bg-muted text-muted-foreground",
            sm ? "h-10 w-10 mb-3" : "h-12 w-12 mb-4"
          )}
        >
          <Icon className={sm ? "h-5 w-5" : "h-6 w-6"} />
        </div>
      )}
      <p className={cn("font-medium text-foreground", sm ? "text-sm" : "text-base")}>{title}</p>
      {description && (
        <p className={cn("text-muted-foreground mt-1 leading-relaxed", sm ? "text-xs max-w-xs" : "text-sm max-w-sm")}>
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
