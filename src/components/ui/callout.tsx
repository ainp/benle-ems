import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Callout —— 提示框「框体外观」的统一来源（软底 + 同色边 + 深字，走 globals.css 语义令牌）。
 * 刻意只管 chrome（背景/边框/文字基色），不规定内部布局：各处提示框内部各有图标/标题/勾选/下拉，
 * 由调用方自行组织 children，避免抽象过度。tone=info 用受控靛蓝（与品牌青绿明确区分）。
 *
 *   <Callout tone="info" className="space-y-2"> ...任意内容... </Callout>
 */
const calloutVariants = cva("rounded-md border p-3 text-sm leading-relaxed", {
  variants: {
    tone: {
      info: "border-info-foreground/20 bg-info text-info-foreground",
      warning: "border-warning-foreground/20 bg-warning text-warning-foreground",
      success: "border-success-foreground/20 bg-success text-success-foreground",
      muted: "border-border bg-muted text-muted-foreground",
    },
  },
  defaultVariants: { tone: "info" },
});

export interface CalloutProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof calloutVariants> {}

export function Callout({ className, tone, ...props }: CalloutProps) {
  return <div className={cn(calloutVariants({ tone }), className)} {...props} />;
}

export { calloutVariants };
