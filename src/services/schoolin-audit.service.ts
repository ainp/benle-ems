/**
 * 校英 SchoolIn 审计日志 service
 *
 * 设计目标：
 *   - fire-and-forget 不阻塞主响应；service 出口外调用 `void recordAudit(...)`
 *   - 写入失败不抛错（仅 console.error），保证主查询不会因审计 DB 异常而失败
 *   - 保留期 1 年；归档由 scripts/cron/archive-schoolin-audit.mjs 处理
 */

import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";

export const SCHOOLIN_AUDIT_ACTIONS = ["view_schools", "view_classes", "view_classmates"] as const;
export const SCHOOLIN_AUDIT_ACTION_LABELS: Record<SchoolInAuditAction, string> = {
  view_schools: "查学校列表",
  view_classes: "查班级列表",
  view_classmates: "查校友",
};
export type SchoolInAuditAction = (typeof SCHOOLIN_AUDIT_ACTIONS)[number];

interface RecordAuditInput {
  userId: string;
  action: SchoolInAuditAction;
  targetSchoolDictId?: string | null;
  grade?: number | null;
  classNo?: number | null;
  resultCount: number;
  request: NextRequest;
  source?: "pc" | "mini";
}

/** 异步落日志，不抛错 */
export async function recordAudit(input: RecordAuditInput): Promise<void> {
  try {
    const ip =
      input.request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      input.request.headers.get("x-real-ip") ||
      null;
    const ua = input.request.headers.get("user-agent")?.slice(0, 500) || null;

    await prisma.schoolInAuditLog.create({
      data: {
        userId: input.userId,
        action: input.action,
        source: input.source ?? "pc",
        targetSchoolDictId: input.targetSchoolDictId ?? null,
        grade: input.grade ?? null,
        classNo: input.classNo ?? null,
        resultCount: input.resultCount,
        ip,
        ua,
      },
    });
  } catch (e) {
    console.error("[schoolin-audit] 写入失败", e);
  }
}

/** 查询审计日志（admin 后台用） */
export async function queryAuditLogs(params: {
  userId?: string;
  action?: SchoolInAuditAction;
  targetSchoolDictId?: string;
  startDate?: Date;
  endDate?: Date;
  page: number;
  pageSize: number;
}) {
  const { userId, action, targetSchoolDictId, startDate, endDate, page, pageSize } = params;
  const where: Record<string, unknown> = {};
  if (userId) where.userId = userId;
  if (action) where.action = action;
  if (targetSchoolDictId) where.targetSchoolDictId = targetSchoolDictId;
  if (startDate || endDate) {
    const range: Record<string, Date> = {};
    if (startDate) range.gte = startDate;
    if (endDate) range.lte = endDate;
    where.createdAt = range;
  }
  const [data, total] = await Promise.all([
    prisma.schoolInAuditLog.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { createdAt: "desc" },
    }),
    prisma.schoolInAuditLog.count({ where }),
  ]);
  return { data, total };
}
