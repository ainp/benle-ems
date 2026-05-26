// 校英 SchoolIn 审计动作 — client 安全的常量 + 类型（纯模块，【不】import prisma）
//
// 为何独立成文件：schoolin/audit/page.tsx 是客户端组件（"use client"），需要 LABELS 渲染。
// 若从 schoolin-audit.service.ts（含 prisma → prisma-rls-context → async_hooks）import 运行时常量，
// 会把整条 server 链拉进 client bundle，async_hooks 在 client/edge 无法解析 → 构建失败（M2.6 暴露）。
// 客户端只 import 本纯模块；service 端 re-export 这些符号，server 调用方无需改动。

export const SCHOOLIN_AUDIT_ACTIONS = ["view_schools", "view_classes", "view_classmates"] as const;

export type SchoolInAuditAction = (typeof SCHOOLIN_AUDIT_ACTIONS)[number];

export const SCHOOLIN_AUDIT_ACTION_LABELS: Record<SchoolInAuditAction, string> = {
  view_schools: "查学校列表",
  view_classes: "查班级列表",
  view_classmates: "查校友",
};
