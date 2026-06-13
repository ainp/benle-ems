/**
 * 首页聚合数据服务
 *
 * 按角色（admin/campus/finance/sales/teacher/reception）一次性聚合首页所有 widget 数据，
 * 避免首页并发请求 N 个 API。每个 collector 内部按 ctx 行级过滤，与 reports 服务共用同一过滤口径。
 */

import { startOfMonth, endOfMonth, startOfWeek } from "date-fns";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { formatYuan } from "@/lib/format-money";
import { startOfTodayShanghai } from "@/lib/date-utils";
import { getLeadBoardCounts } from "@/services/lead-board.service";
import { countPendingAttendances } from "@/services/remedial.service";
import { PENDING_REMEDIAL_DEFAULT_RECENT_DAYS } from "@/schemas/class";
import { getSalesMonthTargetCents } from "@/services/system-config.service";
import type { AuthContext } from "@/lib/with-auth";
import type { HomeRole } from "@/lib/home-role";
import { buildOrgScopeClause } from "@/lib/org-scope";

// Schedule.status: 0=未开始 1=已完成 2=已取消 → UI 三态。campus/teacher/reception 共用。
const SCHEDULE_STATUS_MAP: Record<number, "upcoming" | "ongoing" | "finished"> = {
  0: "upcoming",
  1: "finished",
  2: "finished",
};

/**
 * HomeSummaryParams
 *
 * - campusIds 优先：长度 > 0 → 校区并集过滤（admin/campus/finance/receptionist 多校区用户的默认聚合行为）
 * - campusIds 缺省时 fallback 到 campusId 单值（向后兼容旧调用方）
 * - 两者皆空 → 不加 campus filter（admin 全公司聚合 / sales/teacher 跨校区视图）
 */
export interface HomeSummaryParams {
  campusId?: string;
  campusIds?: string[];
}

// ============== 多校区子句 helper ==============

/**
 * 把 params 推导为标准化 campusIds 数组（null = 不过滤）。
 * Why: 销售/教师跨校区聚合（lessons #172）与多校区财务/校管默认并集共用此入口。
 */
function resolveCampusIds(params: HomeSummaryParams): string[] | null {
  if (params.campusIds && params.campusIds.length > 0) return params.campusIds;
  if (params.campusId) return [params.campusId];
  return null;
}

/**
 * 按 campusIds 构造 Prisma 各处 where 子句 + raw SQL 子句。
 * - campusIds=null → 全部子句为"无过滤"形态
 * - campusIds=非空 → 使用 `IN (...)` 过滤
 *
 * Prisma.raw(alias) 安全：alias 由 collector 写死，非用户输入。
 */
function buildCampusClauses(campusIds: string[] | null) {
  const inFilter = campusIds && campusIds.length > 0 ? { in: campusIds } : undefined;
  const hasFilter = inFilter !== undefined;
  return {
    hasFilter,
    /** 单点提示用：仅在 1 个校区时显示「本校区在读」，否则「全公司/多校区」 */
    isSingleCampus: hasFilter && campusIds!.length === 1,
    orderFilter: hasFilter ? ({ order: { campusId: inFilter } } as const) : undefined,
    refundCampusFilter: hasFilter ? ({ payment: { order: { campusId: inFilter } } } as const) : {},
    orderWhere: hasFilter ? ({ campusId: inFilter } as const) : {},
    classStudentWhere: hasFilter ? ({ class: { campusId: inFilter } } as const) : {},
    scheduleWhere: hasFilter ? ({ campusId: inFilter } as const) : {},
    campusFilter: hasFilter ? ({ campusId: inFilter } as const) : {},
    rawSqlClause(alias: string): Prisma.Sql {
      if (!hasFilter) return Prisma.empty;
      return Prisma.sql`AND ${Prisma.raw(`"${alias}"`)}."campusId" IN (${Prisma.join(campusIds!)})`;
    },
  };
}

// ============== 通用结构 ==============

export interface KpiPayload {
  label: string;
  value: number | string;
  unit?: string;
  hint?: string;
  trend?: { kind: "up" | "down" | "flat"; pct: number };
}

export interface TodoPayload {
  key: string;
  label: string;
  count: number;
  href: string;
  tone?: "default" | "warning" | "danger" | "success";
}

export interface TrendPoint {
  date: string;
  value: number;
  compareValue?: number;
}

export interface PieSlicePayload {
  name: string;
  value: number;
  color?: string;
}

export interface ScheduleItemPayload {
  id: string;
  startTime: string;
  endTime: string;
  className: string;
  classroom?: string;
  studentCount?: number;
  status?: "upcoming" | "ongoing" | "finished";
  href?: string;
}

export interface DataListPayload {
  id: string;
  primary: string;
  secondary?: string;
  trailing?: string;
  badge?: { label: string; tone?: "default" | "warning" | "danger" | "success" };
  href?: string;
}

// ============== 各角色 Summary 类型 ==============

/** 营收对比单行（直营=校区颗粒度，加盟=加盟商 org 颗粒度，共用结构） */
export interface RevenueComparisonRow {
  name: string;
  activeStudents: number;
  revenueYuan: number;
}

export interface AdminHomeSummary {
  kpis: KpiPayload[];
  /** 直营（type=direct，含 HQ）各校区营收对比，校区颗粒度，按营收降序由前端排 */
  directCampusComparison: RevenueComparisonRow[];
  /** 加盟商（type=franchisee）营收对比，按 org 汇总（多校区求和），加盟商颗粒度 */
  franchiseComparison: RevenueComparisonRow[];
  alerts: TodoPayload[];
  revenueTrend: TrendPoint[];
}

export interface CampusHomeSummary {
  kpis: KpiPayload[];
  todaySchedule: ScheduleItemPayload[];
  todos: TodoPayload[];
  studentWarnings: DataListPayload[];
}

export interface FinanceHomeSummary {
  todos: TodoPayload[];
  kpis: KpiPayload[];
  channelDistribution: PieSlicePayload[];
  alerts: DataListPayload[];
}

export interface SalesHomeSummary {
  progress: { value: number; target: number; achievedYuan: number; targetYuan: number };
  kpis: KpiPayload[];
  leadBuckets: { followUp: number; todayContact: number; weekDue: number; signed: number };
  renewalReminders: DataListPayload[];
  myStudents: DataListPayload[];
}

export interface TeacherHomeSummary {
  todaySchedule: ScheduleItemPayload[];
  todos: TodoPayload[];
  kpis: KpiPayload[];
  weeklySchedule: DataListPayload[];
  studentAlerts: DataListPayload[];
}

export interface ReceptionHomeSummary {
  todaySchedule: ScheduleItemPayload[];
  recentVisits: DataListPayload[];
}

export type HomeSummary =
  | { role: "admin"; data: AdminHomeSummary }
  | { role: "campus"; data: CampusHomeSummary }
  | { role: "finance"; data: FinanceHomeSummary }
  | { role: "sales"; data: SalesHomeSummary }
  | { role: "teacher"; data: TeacherHomeSummary }
  | { role: "reception"; data: ReceptionHomeSummary };

/** role → data 类型映射，前端 hook 用 mapped type 收窄泛型返回。 */
export interface HomeSummaryDataMap {
  admin: AdminHomeSummary;
  campus: CampusHomeSummary;
  finance: FinanceHomeSummary;
  sales: SalesHomeSummary;
  teacher: TeacherHomeSummary;
  reception: ReceptionHomeSummary;
}

// ============== 6 个 Collector ==============

/**
 * 全公司 KPI + 趋势 + 异常 + 跨校区对比。
 *
 * 与 finance/sales 同口径：
 *   - 营收 = Payment.status=10 + reviewTime/successTime 在本月
 *   - 在校学员 = ClassStudent.status=1 去重 studentId
 *   - 新签订单 = Order.status∈{5,10,20} + payTime 本月
 *   - 退费 = Refund.approvalStatus=1 + approvedAt 本月
 */
export async function collectAdminSummary(ctx: AuthContext, params: HomeSummaryParams): Promise<AdminHomeSummary> {
  const campusIds = resolveCampusIds(params);
  const clauses = buildCampusClauses(campusIds);
  const { orderFilter, refundCampusFilter, orderWhere, classStudentWhere } = clauses;
  // M2.2-ii 加盟模式 raw SQL scope（campusComparison/getRepeatAbsentStudents/getLowBalanceStudents）
  const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };

  const now = new Date();
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);
  const todayStart = startOfTodayShanghai();
  const trendStart = new Date(todayStart);
  trendStart.setDate(trendStart.getDate() - 6);

  const [monthRevenue, activeStudentsRows, monthNewOrders, monthRefund] = await Promise.all([
    prisma.payment.aggregate({
      _sum: { price: true }, _count: true,
      where: {
        status: 10,
        OR: [
          { successTime: { gte: monthStart, lte: monthEnd } },
          { reviewTime: { gte: monthStart, lte: monthEnd } },
        ],
        ...(orderFilter ?? {}),
      },
    }),
    prisma.classStudent.findMany({
      where: { status: 1, ...classStudentWhere },
      select: { studentId: true },
      distinct: ["studentId"],
    }),
    prisma.order.aggregate({
      _sum: { payPrice: true }, _count: true,
      where: {
        ...orderWhere,
        deletedAt: null,
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart, lte: monthEnd },
      },
    }),
    prisma.refund.aggregate({
      _sum: { refundPrice: true }, _count: true,
      where: {
        approvalStatus: 1,
        approvedAt: { gte: monthStart, lte: monthEnd },
        ...refundCampusFilter,
      },
    }),
  ]);

  // ====== 跨校区对比（单条 raw SQL，避免 N 校区 × 2 queries）======
  // Why: 一个 LEFT JOIN 子查询的语句替代 N × 2 个 query，性能从 52 校区 × 2 = 104 个查询降到 1 个
  //
  // 时区口径对齐（lessons #140 变体）：Prisma aggregate 对无时区 timestamp 列按 Date 的「UTC 分量」
  // 比较，而 $queryRaw 直接注入 Date 会被 node-postgres 按容器本地时区（TZ=Asia/Shanghai）序列化，
  // 与无时区列比较时整体偏 8 小时（退化成 naive UTC 月窗口），导致柱子营收与 KPI 对不上。
  // 解法：显式转成与 Prisma 一致的「UTC naive 字符串」再以 ::timestamp 注入，两条路径统一到上海月口径。
  const monthStartUtc = monthStart.toISOString().slice(0, 23).replace("T", " ");
  const monthEndUtc = monthEnd.toISOString().slice(0, 23).replace("T", " ");
  const campusRows = await prisma.$queryRaw<
    Array<{
      campus_id: string;
      campus_name: string;
      org_id: string;
      org_type: string;
      org_name: string;
      active_students: number;
      revenue_cents: bigint | null;
    }>
  >`
    SELECT c."id" AS campus_id,
           c."name" AS campus_name,
           o."id" AS org_id,
           o."type" AS org_type,
           o."name" AS org_name,
           COALESCE(stu.student_count, 0)::int AS active_students,
           COALESCE(rev.revenue_cents, 0)::bigint AS revenue_cents
    FROM campuses c
    JOIN organizations o ON o.id = c."organizationId" AND o."deletedAt" IS NULL
    LEFT JOIN (
      SELECT cls."campusId" AS campus_id,
             COUNT(DISTINCT cs."studentId") AS student_count
      FROM class_students cs
      JOIN classes cls ON cs."classId" = cls.id
      WHERE cs.status = 1
      GROUP BY cls."campusId"
    ) stu ON c.id = stu.campus_id
    LEFT JOIN (
      SELECT o."campusId" AS campus_id,
             SUM(p.price) AS revenue_cents
      FROM payments p
      JOIN orders o ON p."orderId" = o.id
      WHERE p.status = 10
        AND (
          (p."successTime" >= ${monthStartUtc}::timestamp AND p."successTime" <= ${monthEndUtc}::timestamp)
          OR (p."reviewTime" >= ${monthStartUtc}::timestamp AND p."reviewTime" <= ${monthEndUtc}::timestamp)
        )
      GROUP BY o."campusId"
    ) rev ON c.id = rev.campus_id
    WHERE c."deletedAt" IS NULL
      ${buildOrgScopeClause(orgScope, (ids) => Prisma.sql`AND c."organizationId" IN (${Prisma.join(ids)})`)}
    ORDER BY c."name";
  `;
  // 直营按校区平铺；加盟按 org 汇总（多校区求和）。
  // 累加用 cents（BigInt）再统一取整，避免「各校区先取整再相加」的累计误差。
  const directCampusComparison: RevenueComparisonRow[] = [];
  const franchiseAgg = new Map<string, { name: string; activeStudents: number; revenueCents: bigint }>();
  for (const r of campusRows) {
    const cents = BigInt(r.revenue_cents ?? 0);
    if (r.org_type === "direct") {
      directCampusComparison.push({
        name: r.campus_name,
        activeStudents: r.active_students,
        revenueYuan: Math.round(Number(cents) / 100),
      });
    } else {
      const cur = franchiseAgg.get(r.org_id) ?? { name: r.org_name, activeStudents: 0, revenueCents: BigInt(0) };
      cur.activeStudents += r.active_students;
      cur.revenueCents += cents;
      franchiseAgg.set(r.org_id, cur);
    }
  }
  const franchiseComparison: RevenueComparisonRow[] = Array.from(franchiseAgg.values()).map((o) => ({
    name: o.name,
    activeStudents: o.activeStudents,
    revenueYuan: Math.round(Number(o.revenueCents) / 100),
  }));

  // ====== 近 7 天营收趋势 ======
  const dailyRevenue = await prisma.payment.findMany({
    where: {
      status: 10,
      OR: [
        { successTime: { gte: trendStart } },
        { reviewTime: { gte: trendStart } },
      ],
      ...(orderFilter ?? {}),
    },
    select: { price: true, successTime: true, reviewTime: true },
  });
  const trendMap = new Map<string, number>();
  for (let i = 0; i < 7; i++) {
    const d = new Date(trendStart);
    d.setDate(d.getDate() + i);
    trendMap.set(d.toISOString().slice(0, 10), 0);
  }
  for (const p of dailyRevenue) {
    const t = p.successTime ?? p.reviewTime;
    if (!t) continue;
    const key = t.toISOString().slice(0, 10);
    if (trendMap.has(key)) {
      trendMap.set(key, (trendMap.get(key) ?? 0) + p.price);
    }
  }
  const revenueTrend: TrendPoint[] = Array.from(trendMap.entries()).map(([date, cents]) => ({
    date,
    value: Math.round(cents / 100), // 元
  }));

  // ====== 异常监控 ======
  const [reconcileAnomalyCount, refundPendingCount, jobFailedCount] = await Promise.all([
    prisma.payment.count({
      where: { reviewStatus: 3, ...(orderFilter ?? {}) },
    }),
    prisma.refund.count({
      where: { approvalStatus: 0, ...refundCampusFilter },
    }),
    // BullMQ 失败任务数（聚合所有 queue）
    getFailedJobsCount(),
  ]);

  const incomingCents = monthRevenue._sum.price ?? 0;
  const refundCents = monthRefund._sum.refundPrice ?? 0;

  return {
    kpis: [
      { label: "本月营收", value: formatYuan(incomingCents), hint: `${monthRevenue._count ?? 0} 笔已对账` },
      { label: "在校学员", value: activeStudentsRows.length, unit: "人", hint: "ClassStudent.status=1 去重" },
      { label: "本月新签", value: monthNewOrders._count ?? 0, unit: "单", hint: formatYuan(monthNewOrders._sum.payPrice ?? 0) },
      { label: "本月退费", value: formatYuan(refundCents), hint: `${monthRefund._count ?? 0} 笔已通过` },
    ],
    directCampusComparison,
    franchiseComparison,
    alerts: [
      { key: "reconcile-anomaly", label: "对账异常", count: reconcileAnomalyCount, href: "/finance?tab=reconcile", tone: reconcileAnomalyCount > 0 ? "danger" : "default" },
      { key: "refund-pending", label: "退款待审", count: refundPendingCount, href: "/finance?tab=refunds", tone: refundPendingCount > 0 ? "warning" : "default" },
      { key: "job-failed", label: "调度任务失败", count: jobFailedCount, href: "/admin/jobs", tone: jobFailedCount > 0 ? "danger" : "default" },
    ],
    revenueTrend,
  };
}

/**
 * 学员预警 helper：近 14 天累计缺勤 ≥2 次的学员（最多 5 条，按缺勤次数倒序）。
 * Why: 单次缺勤可能是请假，累计 ≥2 才是真正风险信号。用 raw SQL groupBy + having 一次拿。
 */
async function getRepeatAbsentStudents(
  campusIds: string[] | null,
  teacherUserId: string | undefined,
  orgScope: { orgIds: string[]; orgScopeAll: boolean },
): Promise<DataListPayload[]> {
  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const campusClause = campusIds && campusIds.length > 0
    ? Prisma.sql`AND s."campusId" IN (${Prisma.join(campusIds)})`
    : Prisma.empty;
  const orgClause = buildOrgScopeClause(orgScope, (ids) => Prisma.sql`AND s."organizationId" IN (${Prisma.join(ids)})`);
  // 教师范围：学生通过 ClassStudent + Class.teachers 关联到当前教师
  const teacherClause = teacherUserId
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM class_students cs2
        JOIN class_teachers ct ON cs2."classId" = ct."classId"
        WHERE cs2."studentId" = a."studentId"
          AND cs2.status = 1
          AND ct."userId" = ${teacherUserId}
      )`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<
    Array<{ student_id: string; student_name: string; absent_count: bigint; last_class_name: string | null; last_date: Date }>
  >`
    SELECT a."studentId" AS student_id,
           s.name AS student_name,
           COUNT(*)::bigint AS absent_count,
           MAX(cls.name) AS last_class_name,
           MAX(sch."scheduleDate") AS last_date
    FROM attendances a
    JOIN students s ON a."studentId" = s.id
    JOIN schedules sch ON a."scheduleId" = sch.id
    JOIN classes cls ON sch."classId" = cls.id
    WHERE a.status = 4
      AND sch."scheduleDate" >= ${fourteenDaysAgo}
      AND s."deletedAt" IS NULL
      ${campusClause}
      ${teacherClause}
      ${orgClause}
    GROUP BY a."studentId", s.name
    HAVING COUNT(*) >= 2
    ORDER BY absent_count DESC, last_date DESC
    LIMIT 5;
  `;
  return rows.map((r) => ({
    id: `repeat-absent-${r.student_id}`,
    primary: r.student_name,
    secondary: `${r.last_class_name ?? "未知班级"} · 最近 ${r.last_date.toISOString().slice(0, 10)}`,
    trailing: `${Number(r.absent_count)} 次`,
    badge: { label: "近 14 天缺勤", tone: "danger" as const },
    href: `/students/${r.student_id}`,
  }));
}

/**
 * 学员预警 helper：课时余额 ≤2 的学员（按 student × course sum periodRemains，最多 5 条）。
 * Why: ClassHour 一行一个来源，单个学生在一门课上可能有多行（多次订购）。raw SQL groupBy 一次聚合 + HAVING ≤2。
 */
async function getLowBalanceStudents(
  campusIds: string[] | null,
  orgScope: { orgIds: string[]; orgScopeAll: boolean },
): Promise<DataListPayload[]> {
  const campusClause = campusIds && campusIds.length > 0
    ? Prisma.sql`AND ch."campusId" IN (${Prisma.join(campusIds)})`
    : Prisma.empty;
  const orgClause = buildOrgScopeClause(orgScope, (ids) => Prisma.sql`AND ch."organizationId" IN (${Prisma.join(ids)})`);
  const rows = await prisma.$queryRaw<
    Array<{ student_id: string; student_name: string; course_id: string | null; course_name: string | null; remaining: bigint }>
  >`
    SELECT ch."studentId" AS student_id,
           s.name AS student_name,
           ch."courseId" AS course_id,
           c.name AS course_name,
           SUM(ch."periodRemains")::bigint AS remaining
    FROM class_hours ch
    JOIN students s ON ch."studentId" = s.id
    LEFT JOIN courses c ON ch."courseId" = c.id
    WHERE s."deletedAt" IS NULL
      ${campusClause}
      ${orgClause}
    GROUP BY ch."studentId", s.name, ch."courseId", c.name
    HAVING SUM(ch."periodRemains") > 0 AND SUM(ch."periodRemains") <= 2
    ORDER BY remaining ASC
    LIMIT 5;
  `;
  return rows.map((r) => ({
    id: `low-balance-${r.student_id}-${r.course_id ?? "noc"}`,
    primary: r.student_name,
    secondary: r.course_name ?? "未指定课程",
    trailing: `${Number(r.remaining)} 课时`,
    badge: { label: "课时低", tone: "warning" as const },
    href: `/students/${r.student_id}`,
  }));
}

/** 聚合所有 BullMQ queue 的 failed 数。出错时返回 0（容错优先）。 */
async function getFailedJobsCount(): Promise<number> {
  try {
    const { getAllQueues } = await import("@/lib/jobs/queue");
    const queues = getAllQueues();
    const counts = await Promise.all(queues.map((q) => q.getJobCounts("failed").then((c) => c.failed ?? 0).catch(() => 0)));
    return counts.reduce((s, n) => s + n, 0);
  } catch {
    return 0;
  }
}

/**
 * 本校区运营 KPI + 今日课表 + 待办 + 学员预警。
 *
 * 与 admin 同口径，但锁定 campusId（campus_admin 非超管必传）。
 */
export async function collectCampusSummary(ctx: AuthContext, params: HomeSummaryParams): Promise<CampusHomeSummary> {
  const campusIds = resolveCampusIds(params);
  const clauses = buildCampusClauses(campusIds);
  const { orderFilter, refundCampusFilter, orderWhere, classStudentWhere, scheduleWhere } = clauses;
  const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };

  const now = new Date();
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);
  const todayStart = startOfTodayShanghai();
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);
  const weekStart = startOfWeek(todayStart, { weekStartsOn: 1 });
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const [activeStudentsRows, monthRevenue, monthNewOrders, weekAttRows, todaySchedules, pendingRemedial, repeatAbsent, lowBalance, refundPendingCount] = await Promise.all([
    prisma.classStudent.findMany({
      where: { status: 1, ...classStudentWhere },
      select: { studentId: true },
      distinct: ["studentId"],
    }),
    prisma.payment.aggregate({
      _sum: { price: true }, _count: true,
      where: {
        status: 10,
        OR: [
          { successTime: { gte: monthStart, lte: monthEnd } },
          { reviewTime: { gte: monthStart, lte: monthEnd } },
        ],
        ...(orderFilter ?? {}),
      },
    }),
    prisma.order.aggregate({
      _sum: { payPrice: true }, _count: true,
      where: {
        ...orderWhere,
        deletedAt: null,
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart, lte: monthEnd },
      },
    }),
    prisma.attendance.groupBy({
      by: ["status"],
      where: {
        schedule: {
          ...scheduleWhere,
          scheduleDate: { gte: weekStart, lt: weekEnd },
        },
      },
      _count: true,
    }),
    prisma.schedule.findMany({
      where: {
        ...scheduleWhere,
        scheduleDate: { gte: todayStart, lt: todayEnd },
      },
      take: 10,
      orderBy: { startTime: "asc" },
      include: {
        class: { select: { id: true, name: true } },
        classroom: { select: { name: true } },
      },
    }),
    // 待安排补课：复用 remedial.service.countPendingAttendances（与补课管理列表默认筛选同口径：最近 30 天）
    // 多校区时取首个 id；countPendingAttendances 内部按单值过滤，多校区聚合留待该 service 单独适配
    countPendingAttendances(orgScope, campusIds?.[0], PENDING_REMEDIAL_DEFAULT_RECENT_DAYS).catch(() => 0),
    // 学员预警：近 14 天累计缺勤 ≥2
    getRepeatAbsentStudents(campusIds, undefined, orgScope),
    // 学员预警：课时余额 ≤2
    getLowBalanceStudents(campusIds, orgScope),
    // 退费待审批（财务转为 TodoCard）
    prisma.refund.count({ where: { approvalStatus: 0, ...refundCampusFilter } }),
  ]);

  const totalAtt = weekAttRows.reduce((s, a) => s + a._count, 0);
  const presentAtt = weekAttRows
    .filter((a) => a.status === 1 || a.status === 2)
    .reduce((s, a) => s + a._count, 0);
  const attendanceRate = totalAtt > 0 ? Math.round((presentAtt / totalAtt) * 1000) / 10 : 0;

  return {
    kpis: [
      { label: "在校学员", value: activeStudentsRows.length, unit: "人", hint: clauses.isSingleCampus ? "本校区在读" : clauses.hasFilter ? "多校区在读" : "全公司在读" },
      { label: "本月新签", value: monthNewOrders._count ?? 0, unit: "单", hint: formatYuan(monthNewOrders._sum.payPrice ?? 0) },
      { label: "本月营收", value: formatYuan(monthRevenue._sum.price ?? 0), hint: `${monthRevenue._count ?? 0} 笔已对账` },
      { label: "本周到课率", value: `${attendanceRate}%`, hint: `${presentAtt}/${totalAtt} 出勤` },
    ],
    todaySchedule: todaySchedules.map((s) => ({
      id: s.id,
      startTime: s.startTime,
      endTime: s.endTime,
      className: s.class?.name ?? "未知班级",
      classroom: s.classroom?.name ?? undefined,
      studentCount: s.totalPeriod || undefined,
      status: SCHEDULE_STATUS_MAP[s.status] ?? "upcoming",
      href: `/classes/${s.classId}`,
    })),
    todos: [
      { key: "pending-remedial", label: "待安排补课", count: pendingRemedial, href: "/remedials", tone: pendingRemedial > 0 ? "warning" : "default" },
      { key: "refund-pending", label: "退款待审", count: refundPendingCount, href: "/finance?tab=refunds", tone: refundPendingCount > 0 ? "warning" : "default" },
    ],
    // 合并两类预警：累计缺勤优先（danger），余额低次之（warning），总数最多 8 条
    studentWarnings: [...repeatAbsent, ...lowBalance].slice(0, 8),
  };
}

export async function collectFinanceSummary(ctx: AuthContext, params: HomeSummaryParams): Promise<FinanceHomeSummary> {
  // 行级过滤：通过 payment.order.campusId（与 finance-refund.service.ts queryRefunds 同口径）
  const campusIds = resolveCampusIds(params);
  const { orderFilter, refundCampusFilter } = buildCampusClauses(campusIds);

  const now = new Date();
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);

  // ====== 4 件套（pending counts）======
  const [voucherPending, reconcileAnomaly, refundPending, periodRefundPending] = await Promise.all([
    prisma.payment.count({
      where: {
        reviewStatus: 1, // 待审核
        ...(orderFilter ?? {}),
      },
    }),
    prisma.payment.count({
      where: {
        reviewStatus: 3, // 对账异常
        ...(orderFilter ?? {}),
      },
    }),
    prisma.refund.count({
      where: {
        approvalStatus: 0,
        refundType: { not: 2 }, // 排除按期退
        ...refundCampusFilter,
      },
    }),
    prisma.refund.count({
      where: {
        approvalStatus: 0,
        refundType: 2,
        ...refundCampusFilter,
      },
    }),
  ]);

  // ====== 本月资金 KPI ======
  const [monthIncoming, inFlight, monthRefund, channelGroups] = await Promise.all([
    // 本月入账：Payment.status=10 + reviewTime 在本月（offline 走 reviewTime；wechat/alipay 走 successTime）
    // 简化口径：用 successTime（线上回调时间）+ reviewTime（offline 通过时间），二选一非空且在本月
    prisma.payment.aggregate({
      _sum: { price: true },
      _count: true,
      where: {
        status: 10,
        OR: [
          { successTime: { gte: monthStart, lte: monthEnd } },
          { reviewTime: { gte: monthStart, lte: monthEnd } },
        ],
        ...(orderFilter ?? {}),
      },
    }),
    // 在途资金：Payment.status=5（已支付待对账）
    prisma.payment.aggregate({
      _sum: { price: true },
      _count: true,
      where: {
        status: 5,
        ...(orderFilter ?? {}),
      },
    }),
    // 本月退款：Refund.approvalStatus=1（已通过）+ approvedAt 在本月
    prisma.refund.aggregate({
      _sum: { refundPrice: true },
      _count: true,
      where: {
        approvalStatus: 1,
        approvedAt: { gte: monthStart, lte: monthEnd },
        ...refundCampusFilter,
      },
    }),
    // 三方支付分布：本月入账按 payMethod groupBy
    prisma.payment.groupBy({
      by: ["payMethod"],
      _sum: { price: true },
      _count: true,
      where: {
        status: 10,
        OR: [
          { successTime: { gte: monthStart, lte: monthEnd } },
          { reviewTime: { gte: monthStart, lte: monthEnd } },
        ],
        ...(orderFilter ?? {}),
      },
    }),
  ]);

  // ====== 告警列表 ======
  // 1. 审批拒退死锁（已被 refundType=5 工单覆盖，但单独列出方便财务关注）
  // 2. 本月对账丢账（Payment.status=30 + reviewStatus=3 + 本月关闭）
  const [approvalRejectedRefundCount, reconcileLossList] = await Promise.all([
    prisma.refund.count({
      where: {
        approvalStatus: 0,
        refundType: 5,
        ...refundCampusFilter,
      },
    }),
    prisma.payment.findMany({
      where: {
        status: 30,
        reviewStatus: 3,
        updatedAt: { gte: monthStart, lte: monthEnd },
        ...(orderFilter ?? {}),
      },
      take: 5,
      orderBy: { updatedAt: "desc" },
      include: {
        order: { select: { no: true, student: { select: { name: true } } } },
      },
    }),
  ]);

  // ====== 装配返回 ======
  const incomingCents = monthIncoming._sum.price ?? 0;
  const inFlightCents = inFlight._sum.price ?? 0;
  const refundCents = monthRefund._sum.refundPrice ?? 0;
  const netCents = incomingCents - refundCents;

  const channelLabel: Record<string, string> = {
    offline: "线下转账",
    wechat: "微信支付",
    alipay: "支付宝",
  };
  const channelColors: Record<string, string> = {
    offline: "hsl(38 92% 50%)",
    wechat: "hsl(142 71% 45%)",
    alipay: "hsl(217 91% 60%)",
  };
  const channelDistribution: PieSlicePayload[] = channelGroups
    .filter((g) => g.payMethod && (g._sum.price ?? 0) > 0)
    .map((g) => ({
      name: channelLabel[g.payMethod!] ?? g.payMethod!,
      value: g._sum.price ?? 0,
      color: channelColors[g.payMethod!],
    }));

  const alerts: DataListPayload[] = [];
  if (approvalRejectedRefundCount > 0) {
    alerts.push({
      id: "approval-rejected-deadlock",
      primary: `审批拒退死锁工单 ${approvalRejectedRefundCount} 单`,
      secondary: "审批被拒后客户已扣款，需财务审批退款",
      badge: { label: "待审批", tone: "danger" },
      href: "/finance?tab=refunds",
    });
  }
  for (const p of reconcileLossList) {
    alerts.push({
      id: `reconcile-loss-${p.id}`,
      primary: p.order?.no ?? p.id,
      secondary: `${p.order?.student?.name ?? "未知学员"} · 对账丢账已关闭`,
      trailing: formatYuan(p.price),
      badge: { label: "丢账", tone: "danger" },
      href: `/orders/${p.orderId ?? ""}`,
    });
  }

  return {
    todos: [
      { key: "voucher-pending", label: "凭证待审", count: voucherPending, href: "/finance?tab=payments", tone: voucherPending > 0 ? "warning" : "default" },
      { key: "reconcile-anomaly", label: "对账异常", count: reconcileAnomaly, href: "/finance?tab=reconcile", tone: reconcileAnomaly > 0 ? "danger" : "default" },
      { key: "refund-pending", label: "退款审批", count: refundPending, href: "/finance?tab=refunds", tone: refundPending > 0 ? "warning" : "default" },
      { key: "period-refund-pending", label: "按期退审批", count: periodRefundPending, href: "/finance?tab=refunds", tone: periodRefundPending > 0 ? "warning" : "default" },
    ],
    kpis: [
      { label: "本月入账", value: formatYuan(incomingCents), hint: `${monthIncoming._count ?? 0} 笔` },
      { label: "在途资金", value: formatYuan(inFlightCents), hint: `${inFlight._count ?? 0} 笔待对账` },
      { label: "本月退款", value: formatYuan(refundCents), hint: `${monthRefund._count ?? 0} 笔` },
      { label: "净流入", value: formatYuan(netCents), hint: "入账 - 退款" },
    ],
    channelDistribution,
    alerts,
  };
}

export async function collectSalesSummary(ctx: AuthContext, params: HomeSummaryParams): Promise<SalesHomeSummary> {
  // 行级过滤：sales 角色强制 salesUserId=ctx.userId；管理层切到 /home/sales 视角 salesUserId=undefined（看全部）
  const isSalesRole = ctx.roles.includes("sales") && !ctx.isSuperAdmin;
  const salesUserId = isSalesRole ? ctx.userId : undefined;
  // 销售视角下「我的业绩」跨校区聚合（lessons #172：销售可能跨校区跟单，强制清空 campusIds）；
  // 管理层视角按 params 校区下钻（支持多校区并集）
  const campusIds = isSalesRole ? null : resolveCampusIds(params);
  const { campusFilter: campusOrderFilter } = buildCampusClauses(campusIds);

  const todayStart = startOfTodayShanghai();
  const monthStart = startOfMonth(todayStart);

  // 线索过滤的 campus（lead-board.service 必填 campusId 数组，super_admin 无 campus 时聚合全部）
  let leadCampusFilter: string | string[];
  if (campusIds && campusIds.length > 0) {
    leadCampusFilter = campusIds.length === 1 ? campusIds[0] : campusIds;
  } else {
    const allCampuses = await prisma.campus.findMany({ select: { id: true } });
    leadCampusFilter = allCampuses.map((c) => c.id);
  }

  // 销售 / 学员订单过滤
  const orderSellerFilter = salesUserId ? { sellerId: salesUserId } : {};

  // 月目标：sales 角色查自己 user-specific 优先；管理层切到 sales 视角查 default
  const monthTargetCents = await getSalesMonthTargetCents(salesUserId);

  const [leadCounts, newOrderStats, renewOrderStats, recentOrders, renewalCandidates, monthStudentRows] = await Promise.all([
    // 线索看板（复用 lead-board.service 行级口径）
    getLeadBoardCounts({
      campusId: leadCampusFilter,
      salesUserId: salesUserId ?? null,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    }).catch(() => ({
      unfollowedTotal: 0,
      newLeadsToday: 0,
      unfollowedByType: { overdueFirstTouch: 0, overdueFollowUp: 0, explicitUntouched: 0 },
    })),
    // 本月新签订单（businessType=new + 已支付）
    prisma.order.aggregate({
      where: {
        ...campusOrderFilter,
        ...orderSellerFilter,
        deletedAt: null,
        businessType: "new",
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart },
      },
      _sum: { payPrice: true },
      _count: true,
    }),
    // 本月续费订单
    prisma.order.aggregate({
      where: {
        ...campusOrderFilter,
        ...orderSellerFilter,
        deletedAt: null,
        businessType: "renew",
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart },
      },
      _sum: { payPrice: true },
      _count: true,
    }),
    // 我的最近订单（7 天内学员动态）—— 取 5 条
    prisma.order.findMany({
      where: {
        ...campusOrderFilter,
        ...orderSellerFilter,
        deletedAt: null,
        status: { in: [5, 10, 20] },
        payTime: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
      take: 5,
      orderBy: { payTime: "desc" },
      include: {
        student: { select: { name: true } },
      },
    }),
    // 续费提醒：60-90 天前签约的学员（接近续费窗口）—— 取 5 条
    prisma.order.findMany({
      where: {
        ...campusOrderFilter,
        ...orderSellerFilter,
        deletedAt: null,
        status: { in: [5, 10, 20] },
        payTime: {
          gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000),
          lte: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
        },
      },
      take: 5,
      orderBy: { payTime: "desc" },
      distinct: ["studentId"],
      include: {
        student: { select: { id: true, name: true } },
      },
    }),
    // 本月新增学员 = 本月所有已支付订单的 distinct studentId
    prisma.order.findMany({
      where: {
        ...campusOrderFilter,
        ...orderSellerFilter,
        deletedAt: null,
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart },
      },
      select: { studentId: true },
      distinct: ["studentId"],
    }),
  ]);

  const newAmount = newOrderStats._sum.payPrice ?? 0;
  const renewAmount = renewOrderStats._sum.payPrice ?? 0;
  const achievedCents = newAmount + renewAmount;
  const signedCount = newOrderStats._count + renewOrderStats._count;

  const monthStudentCount = monthStudentRows.length;

  return {
    progress: {
      value: achievedCents,
      target: monthTargetCents,
      achievedYuan: Math.round(achievedCents / 100),
      targetYuan: Math.round(monthTargetCents / 100),
    },
    kpis: [
      { label: "本月签单数", value: signedCount, unit: "单", hint: `招新 ${newOrderStats._count} / 续费 ${renewOrderStats._count}` },
      { label: "本月签单金额", value: formatYuan(achievedCents), hint: `招新 ${formatYuan(newAmount, { withSymbol: false })} / 续费 ${formatYuan(renewAmount, { withSymbol: false })}` },
      { label: "本月新增学员", value: monthStudentCount, unit: "人", hint: "本月已支付订单去重" },
    ],
    leadBuckets: {
      followUp: leadCounts.unfollowedTotal,
      todayContact: leadCounts.newLeadsToday,
      weekDue: leadCounts.unfollowedByType.overdueFollowUp,
      signed: signedCount,
    },
    renewalReminders: renewalCandidates.map((o) => ({
      id: `renewal-${o.id}`,
      primary: o.student?.name ?? "未知学员",
      secondary: `${o.no} · 距签约 ${Math.round((Date.now() - (o.payTime?.getTime() ?? Date.now())) / (24 * 60 * 60 * 1000))} 天`,
      trailing: formatYuan(o.payPrice),
      badge: { label: "可联系续费", tone: "warning" as const },
      href: `/students/${o.studentId}`,
    })),
    myStudents: recentOrders.map((o) => ({
      id: `recent-${o.id}`,
      primary: o.student?.name ?? "未知学员",
      secondary: `${o.no} · ${o.payTime?.toISOString().slice(0, 10) ?? "—"}`,
      trailing: formatYuan(o.payPrice),
      badge: { label: o.businessType === "renew" ? "续费" : "新签", tone: o.businessType === "renew" ? "success" as const : "default" as const },
      href: `/orders/${o.id}`,
    })),
  };
}

export async function collectTeacherSummary(ctx: AuthContext, params: HomeSummaryParams): Promise<TeacherHomeSummary> {
  // 教师角色行级过滤：classes.teachers.some.userId=ctx.userId（与 student.service queryStudents 同口径）
  const isTeacherRole = ctx.roles.includes("teacher") && !ctx.isSuperAdmin;
  const teacherUserId = isTeacherRole ? ctx.userId : undefined;
  // 教师跨校区聚合（同 sales 设计，名下班级可能跨校区）；管理层视角按 params 校区下钻（多校区并集）
  const campusIds = isTeacherRole ? null : resolveCampusIds(params);

  const todayStart = startOfTodayShanghai();
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);
  todayEnd.setMilliseconds(todayEnd.getMilliseconds() - 1);
  const monthStart = startOfMonth(todayStart);
  const weekStart = startOfWeek(todayStart, { weekStartsOn: 1 });
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  // 教师范围：Schedule.teacherId=teacherUserId OR class.teachers.some.userId=teacherUserId
  const scheduleTeacherFilter = teacherUserId
    ? { OR: [{ teacherId: teacherUserId }, { class: { teachers: { some: { userId: teacherUserId } } } }] }
    : {};
  const { campusFilter } = buildCampusClauses(campusIds);

  const [todaySchedules, weekSchedules, homeworkPending, weekAttendances, monthFinishedSchedules, repeatAbsent] = await Promise.all([
    // 今日课表
    prisma.schedule.findMany({
      where: {
        scheduleDate: { gte: todayStart, lt: todayEnd },
        ...scheduleTeacherFilter,
        ...campusFilter,
      },
      take: 10,
      orderBy: { startTime: "asc" },
      include: {
        class: { select: { id: true, name: true } },
        classroom: { select: { name: true } },
      },
    }),
    // 本周课表（预览）
    prisma.schedule.findMany({
      where: {
        scheduleDate: { gte: weekStart, lt: weekEnd },
        ...scheduleTeacherFilter,
        ...campusFilter,
      },
      take: 10,
      orderBy: [{ scheduleDate: "asc" }, { startTime: "asc" }],
      include: {
        class: { select: { id: true, name: true } },
      },
    }),
    // 未批作业（HomeworkStudent.status=1 已提交未批改）
    // 注意 class 字段必须合并写，不能 spread 两个 { class: ... } —— 后者会整体覆盖前者，
    // 导致 teacher 过滤静默丢失（当前 isTeacherRole 时 campusIds=null 兜底，但合并写法更稳健）。
    prisma.homeworkStudent.count({
      where: {
        status: 1,
        homework: {
          class: {
            ...(teacherUserId ? { teachers: { some: { userId: teacherUserId } } } : {}),
            ...(campusIds && campusIds.length > 0 ? { campusId: { in: campusIds } } : {}),
          },
        },
      },
    }),
    // 本周考勤聚合（到课率）
    prisma.attendance.groupBy({
      by: ["status"],
      where: {
        schedule: {
          ...scheduleTeacherFilter,
          scheduleDate: { gte: weekStart, lt: weekEnd },
          ...campusFilter,
        },
      },
      _count: true,
    }),
    // 本月已上课时（Schedule.status=1 已完成）
    prisma.schedule.aggregate({
      where: {
        status: 1,
        scheduleDate: { gte: monthStart, lt: todayEnd },
        ...scheduleTeacherFilter,
        ...campusFilter,
      },
      _sum: { deduct: true },
      _count: true,
    }),
    // 学员预警：近 14 天累计缺勤 ≥2（教师视角，按 class.teachers 过滤学生范围）
    getRepeatAbsentStudents(campusIds, teacherUserId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }),
  ]);

  // 计算本周到课率
  const totalAttendance = weekAttendances.reduce((s, a) => s + a._count, 0);
  const presentCount = weekAttendances
    .filter((a) => a.status === 1 || a.status === 2) // 到课 + 迟到
    .reduce((s, a) => s + a._count, 0);
  const attendanceRate = totalAttendance > 0 ? Math.round((presentCount / totalAttendance) * 1000) / 10 : 0;
  const monthPeriods = monthFinishedSchedules._sum.deduct ?? 0;

  return {
    todaySchedule: todaySchedules.map((s) => ({
      id: s.id,
      startTime: s.startTime,
      endTime: s.endTime,
      className: s.class?.name ?? "未知班级",
      classroom: s.classroom?.name ?? undefined,
      studentCount: s.totalPeriod || undefined,
      status: SCHEDULE_STATUS_MAP[s.status] ?? "upcoming",
      href: `/classes/${s.classId}`,
    })),
    todos: [
      { key: "homework-pending", label: "未批作业", count: homeworkPending, href: "/classes", tone: homeworkPending > 0 ? "warning" : "default" },
      { key: "leave-pending", label: "学员缺勤（近 14 天 ≥2 次）", count: repeatAbsent.length, href: "/classes", tone: repeatAbsent.length > 0 ? "warning" : "default" },
    ],
    kpis: [
      { label: "本周到课率", value: `${attendanceRate}%`, hint: `${presentCount}/${totalAttendance} 出勤` },
      { label: "本月已上课时", value: monthPeriods, unit: "课时", hint: `${monthFinishedSchedules._count} 节已完成` },
    ],
    weeklySchedule: weekSchedules.map((s) => ({
      id: `week-${s.id}`,
      primary: `${s.scheduleDate.toISOString().slice(5, 10)} · ${s.class?.name ?? "未知班级"}`,
      secondary: `${s.startTime} - ${s.endTime}`,
      badge: s.status === 1 ? { label: "已完成", tone: "success" as const } : s.status === 2 ? { label: "已取消", tone: "default" as const } : { label: "待开始", tone: "default" as const },
      href: `/classes/${s.classId}`,
    })),
    studentAlerts: repeatAbsent,
  };
}

/**
 * 前台首页：今日校区课表（接待家长来访可查）+ 本日到访（M6 阶段暂留空，未来接 Visit 表）。
 */
export async function collectReceptionSummary(_ctx: AuthContext, params: HomeSummaryParams): Promise<ReceptionHomeSummary> {
  const campusIds = resolveCampusIds(params);
  const { scheduleWhere } = buildCampusClauses(campusIds);

  const todayStart = startOfTodayShanghai();
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);

  const todaySchedules = await prisma.schedule.findMany({
    where: {
      ...scheduleWhere,
      scheduleDate: { gte: todayStart, lt: todayEnd },
    },
    take: 20,
    orderBy: { startTime: "asc" },
    include: {
      class: { select: { id: true, name: true } },
      classroom: { select: { name: true } },
      teacher: { select: { nickname: true, username: true } },
    },
  });

  return {
    todaySchedule: todaySchedules.map((s) => ({
      id: s.id,
      startTime: s.startTime,
      endTime: s.endTime,
      className: `${s.class?.name ?? "未知班级"}${s.teacher?.nickname ? " · " + s.teacher.nickname : ""}`,
      classroom: s.classroom?.name ?? undefined,
      studentCount: s.totalPeriod || undefined,
      status: SCHEDULE_STATUS_MAP[s.status] ?? "upcoming",
      href: `/classes/${s.classId}`,
    })),
    recentVisits: [], // 未来接 Visit 表（来访登记），M6 阶段先留空
  };
}

// ============== 统一入口 ==============

/**
 * 按 role 分发到对应 collector，返回带 discriminator 的统一响应。
 * 调用方（API 路由）只需透传 ctx + role，无需关心字段差异。
 */
export async function collectHomeSummary(
  ctx: AuthContext,
  role: HomeRole,
  params: HomeSummaryParams,
): Promise<HomeSummary> {
  switch (role) {
    case "admin":
      return { role, data: await collectAdminSummary(ctx, params) };
    case "campus":
      return { role, data: await collectCampusSummary(ctx, params) };
    case "finance":
      return { role, data: await collectFinanceSummary(ctx, params) };
    case "sales":
      return { role, data: await collectSalesSummary(ctx, params) };
    case "teacher":
      return { role, data: await collectTeacherSummary(ctx, params) };
    case "reception":
      return { role, data: await collectReceptionSummary(ctx, params) };
  }
}
