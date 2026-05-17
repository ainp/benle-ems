/**
 * 销售线索看板 service
 *
 * 提供「未跟进线索」+「今日新增 Lead」两个核心指标的计数与列表查询。
 * 数据范围：根据 RBAC scope 自动行级过滤（sales 仅自己 / campus_admin 仅当前校区）。
 *
 * 未跟进口径（A∪B∪C，命中任一即进列表）：
 *   A. 新 lead 超 SLA 未首触：firstTouchedAt IS NULL AND createdAt < now - SLA_FIRST_TOUCH_HOURS
 *   B. 跟进中超 SLA 未续触：followUpProgress ∈ [1,4] AND lastFollowUpAt < now - SLA_FOLLOW_UP_DAYS
 *   C. 显式标记未跟进：followUpProgress = 0
 *   排除：followUpProgress ∈ [5,6,7]（成交/无效/流失）
 *
 *   注：A∪B∪C 不互斥（如 progress=0 + firstTouchedAt=null + createdAt<24h前 同时满足 A 和 C），
 *   故 unfollowedTotal 必须独立查询 OR 去重 count，不能简单求和。
 *
 * 今日新增口径：createdAt >= 今日 00:00 (Asia/Shanghai)
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { SLA_FIRST_TOUCH_HOURS, SLA_FOLLOW_UP_DAYS } from "@/lib/lead-sla";

export type UnfollowedType = "all" | "overdueFirstTouch" | "overdueFollowUp" | "explicitUntouched";

export interface LeadBoardScope {
  /** 单校区传 string；跨绑定校区聚合传 string[]（mini sales-view KPI 与 mini-workbench badge 对齐） */
  campusId: string | string[];
  /** 销售视角传 userId 限制只看自己；其它角色传 null */
  salesUserId?: string | null;
}

export interface LeadBoardCounts {
  unfollowedTotal: number;
  unfollowedByType: {
    overdueFirstTouch: number;
    overdueFollowUp: number;
    explicitUntouched: number;
  };
  newLeadsToday: number;
}

const EXCLUDED_PROGRESSES = [5, 6, 7]; // 已成交 / 无效 / 流失

function startOfTodayShanghai(): Date {
  // 取 UTC 时间换算到 Shanghai (UTC+8)，再取该日 00:00 的 UTC 时刻
  const offset = 8 * 60 * 60 * 1000;
  const shanghai = new Date(Date.now() + offset);
  return new Date(
    Date.UTC(shanghai.getUTCFullYear(), shanghai.getUTCMonth(), shanghai.getUTCDate()) - offset,
  );
}

/** scope 过滤 + 软删除（不含 progress 排除，A/B/C 自带各自的 progress 约束） */
function buildScopeWhere(scope: LeadBoardScope): Prisma.LeadWhereInput {
  return {
    campusId: Array.isArray(scope.campusId) ? { in: scope.campusId } : scope.campusId,
    deletedAt: null,
    ...(scope.salesUserId ? { salesUserId: scope.salesUserId } : {}),
  };
}

/** A 类增量条件（不含 scope） */
function whereOverdueFirstTouch(): Prisma.LeadWhereInput {
  return {
    firstTouchedAt: null,
    createdAt: { lt: new Date(Date.now() - SLA_FIRST_TOUCH_HOURS * 60 * 60 * 1000) },
    followUpProgress: { notIn: EXCLUDED_PROGRESSES },
  };
}

/** B 类增量条件 */
function whereOverdueFollowUp(): Prisma.LeadWhereInput {
  return {
    followUpProgress: { in: [1, 2, 3, 4] },
    firstTouchedAt: { not: null },
    lastFollowUpAt: { lt: new Date(Date.now() - SLA_FOLLOW_UP_DAYS * 24 * 60 * 60 * 1000) },
  };
}

/** C 类增量条件 */
function whereExplicitUntouched(): Prisma.LeadWhereInput {
  return { followUpProgress: 0 };
}

/** 拼装 scope + 单类条件（用于按类型分别 count / list） */
function withScope(
  scope: LeadBoardScope,
  incremental: Prisma.LeadWhereInput,
): Prisma.LeadWhereInput {
  return { ...buildScopeWhere(scope), ...incremental };
}

/** A∪B∪C 合集 — scope 外层 + OR 数组只放增量 */
function buildUnfollowedAllWhere(scope: LeadBoardScope): Prisma.LeadWhereInput {
  return {
    ...buildScopeWhere(scope),
    OR: [whereOverdueFirstTouch(), whereOverdueFollowUp(), whereExplicitUntouched()],
  };
}

const LEAD_LIST_INCLUDE = {
  student: { select: { id: true, name: true, mobile: true, gender: true, birthday: true } },
  campus: { select: { id: true, name: true } },
  salesUser: {
    select: {
      id: true,
      nickname: true,
      status: true,
      deletedAt: true,
      successor: { select: { id: true, nickname: true } },
    },
  },
} as const;

export async function getLeadBoardCounts(scope: LeadBoardScope): Promise<LeadBoardCounts> {
  const todayStart = startOfTodayShanghai();
  const todayWhere: Prisma.LeadWhereInput = {
    ...buildScopeWhere(scope),
    createdAt: { gte: todayStart },
  };

  const [overdueFirstTouch, overdueFollowUp, explicitUntouched, newLeadsToday, unfollowedTotal] =
    await Promise.all([
      prisma.lead.count({ where: withScope(scope, whereOverdueFirstTouch()) }),
      prisma.lead.count({ where: withScope(scope, whereOverdueFollowUp()) }),
      prisma.lead.count({ where: withScope(scope, whereExplicitUntouched()) }),
      prisma.lead.count({ where: todayWhere }),
      prisma.lead.count({ where: buildUnfollowedAllWhere(scope) }),
    ]);

  return {
    unfollowedTotal,
    unfollowedByType: { overdueFirstTouch, overdueFollowUp, explicitUntouched },
    newLeadsToday,
  };
}

const TYPE_TO_WHERE: Record<Exclude<UnfollowedType, "all">, () => Prisma.LeadWhereInput> = {
  overdueFirstTouch: whereOverdueFirstTouch,
  overdueFollowUp: whereOverdueFollowUp,
  explicitUntouched: whereExplicitUntouched,
};

export async function getUnfollowedLeads(
  scope: LeadBoardScope,
  params: { type: UnfollowedType; page: number; pageSize: number },
) {
  const { type, page, pageSize } = params;
  const where =
    type === "all"
      ? buildUnfollowedAllWhere(scope)
      : withScope(scope, TYPE_TO_WHERE[type]());

  const skip = (page - 1) * pageSize;
  const [data, total] = await Promise.all([
    prisma.lead.findMany({
      where,
      skip,
      take: pageSize,
      // firstTouchedAt 为 NULL 的最久未触达，优先级最高
      orderBy: [{ firstTouchedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
      include: LEAD_LIST_INCLUDE,
    }),
    prisma.lead.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

export async function getNewLeadsToday(
  scope: LeadBoardScope,
  params: { page: number; pageSize: number },
) {
  const { page, pageSize } = params;
  const where: Prisma.LeadWhereInput = {
    ...buildScopeWhere(scope),
    createdAt: { gte: startOfTodayShanghai() },
  };

  const skip = (page - 1) * pageSize;
  const [data, total] = await Promise.all([
    prisma.lead.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: LEAD_LIST_INCLUDE,
    }),
    prisma.lead.count({ where }),
  ]);

  return { data, total, page, pageSize };
}
