"use client";

import { type CSSProperties, type ReactNode } from "react";
import { FileSignature } from "lucide-react";

/**
 * 公共签约页外壳 —— 品牌头（图标 + 标题 + 签约主体名）+ 移动端居中容器。
 * 品牌头占 staggered 序号 0；children（只读信息卡从 1 起、SignForm 从 2 起）接续级联。
 */
export function SignShell({
  companyName,
  children,
}: {
  companyName: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-10 pt-4">
      <header
        className="animate-fade-up flex flex-col items-center gap-2 py-4 text-center"
        style={{ "--index": 0 } as CSSProperties}
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <FileSignature className="h-6 w-6" />
        </span>
        <h1 className="text-xl font-bold tracking-normal">培训服务合同签署</h1>
        <p className="text-xs text-muted-foreground">{companyName}</p>
      </header>
      {children}
    </div>
  );
}
