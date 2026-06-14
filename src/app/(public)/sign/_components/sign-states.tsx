"use client";

import { type CSSProperties } from "react";
import { Check, FileX2 } from "lucide-react";

/** 加载态 —— 骨架屏（贴合品牌头 + 表单卡布局），替代通用转圈 spinner。 */
export function SignLoading() {
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-10 pt-4">
      <div className="flex flex-col items-center gap-2 py-4">
        <div className="h-12 w-12 animate-pulse rounded-xl bg-muted" />
        <div className="h-5 w-44 animate-pulse rounded bg-muted" />
        <div className="h-3 w-28 animate-pulse rounded bg-muted" />
      </div>
      {[0, 1].map((i) => (
        <div key={i} className="space-y-3 rounded-lg border bg-card p-5 shadow-sm">
          <div className="h-4 w-24 animate-pulse rounded bg-muted" />
          <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
          <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
          <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
        </div>
      ))}
    </div>
  );
}

/** 失效态 —— 合同/订单不存在或已撤回。给出原因与下一步引导，而非一行裸文字。 */
export function SignNotFound({ message }: { message: string }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <FileX2 className="h-7 w-7" />
      </span>
      <h1 className="text-lg font-semibold">{message}</h1>
      <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
        链接可能已过期，或合同已被撤回。请联系您的课程顾问重新获取签署链接。
      </p>
    </div>
  );
}

/** 成功态 —— 品牌青绿圆底 + 白勾，带完成感与进场动效。 */
export function SignSuccess({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 px-6 text-center">
      <span
        className="animate-fade-up flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground"
        style={{ "--index": 0 } as CSSProperties}
      >
        <Check className="h-8 w-8" strokeWidth={3} />
      </span>
      <h1 className="animate-fade-up text-xl font-bold" style={{ "--index": 1 } as CSSProperties}>
        {title}
      </h1>
      {items.length > 0 && (
        <div
          className="animate-fade-up space-y-1 text-sm text-muted-foreground"
          style={{ "--index": 2 } as CSSProperties}
        >
          {items.map((it, i) => (
            <p key={i}>{it}</p>
          ))}
        </div>
      )}
    </div>
  );
}
