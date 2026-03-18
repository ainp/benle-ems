"use client";

import React from "react";

// 信息行组件：左侧标签 + 右侧值
export function InfoRow({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      {children || <span>{value}</span>}
    </div>
  );
}
