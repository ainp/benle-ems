import { prisma } from "@/lib/prisma";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import type {
  ClassHourQueryInput,
  LedgerQueryInput,
} from "@/schemas/class-hour";

/**
 * ClassHourLedger / ClassHourAdjust 无 organizationId 直列：
 * Ledger 走 classHour.organizationId 嵌套，Adjust 走 campus.organizationId 嵌套。
 * fail-closed：orgScopeAll=false 且 orgIds=[] 时拼 ["__NO_ORG__"] 必返 0 行。
 */
function nestedOrgWhere(
  orgScope: OrgScopeInput,
  relation: "classHour" | "campus",
): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { [relation]: { organizationId: { in: orgIds } } };
}

// ========== 课时余额查询 ==========

/** 查询课时余额列表 */
export async function queryClassHours(input: ClassHourQueryInput, orgScope: OrgScopeInput) {
  const { campusId, studentId, courseId, deprecated, salesUserId, teacherUserId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  // ClassHour 有 organizationId 直列 → withOrgScope 直接过滤
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = withOrgScope({}, orgScope);
  if (campusId) where.campusId = campusId;
  if (studentId) where.studentId = studentId;
  if (courseId) where.courseId = courseId;
  if (deprecated !== undefined) where.deprecated = deprecated;
  // sales 角色：只看自己名下学生的课时（通过 lead.salesUserId）
  if (salesUserId) {
    where.student = { lead: { salesUserId } };
  }
  // teacher 角色：只看自己任教班级里在读学生的课时（不依赖考勤记录是否产生）
  if (teacherUserId) {
    where.student = {
      classStudents: {
        some: {
          status: 1,
          class: {
            teachers: { some: { userId: teacherUserId } },
          },
        },
      },
    };
  }

  const [data, total] = await Promise.all([
    prisma.classHour.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        campus: { select: { id: true, name: true } },
        course: { select: { id: true, name: true } },
        rootCategory: { select: { id: true, name: true } },
        order: { select: { id: true, no: true } },
      },
    }),
    prisma.classHour.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 获取课时详情（含 Ledger）— org 守卫：不在 scope 内返回 null（API 层转 404） */
export async function getClassHourById(id: string, orgScope: OrgScopeInput) {
  return prisma.classHour.findFirst({
    where: withOrgScope({ id }, orgScope),
    include: {
      student: { select: { id: true, name: true } },
      campus: { select: { id: true, name: true } },
      course: { select: { id: true, name: true } },
      order: { select: { id: true, no: true } },
      ledger: { orderBy: { createdAt: "desc" }, take: 50 },
      adjusts: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: {
          checker: { select: { id: true, nickname: true } },
        },
      },
    },
  });
}

/** 查询学生课时汇总 */
export async function getStudentClassHourSummary(studentId: string, orgScope: OrgScopeInput, campusId?: string) {
  const where: Record<string, unknown> = withOrgScope({ studentId, deprecated: false }, orgScope);
  if (campusId) where.campusId = campusId;

  const classHours = await prisma.classHour.findMany({
    where,
    include: {
      course: { select: { id: true, name: true } },
      rootCategory: { select: { id: true, name: true } },
    },
  });

  const totalPeriod = classHours.reduce((s, ch) => s + ch.period, 0);
  const totalRemains = classHours.reduce((s, ch) => s + ch.periodRemains, 0);
  const totalTuition = classHours.reduce((s, ch) => s + ch.tuition, 0);
  const totalTuitionRemains = classHours.reduce((s, ch) => s + ch.tuitionRemains, 0);

  return {
    classHours,
    summary: { totalPeriod, totalRemains, totalTuition, totalTuitionRemains },
  };
}

// ========== Ledger 查询 ==========

/** 查询课时变更日志（ClassHourLedger 无直列 → classHour.organizationId 嵌套过滤） */
export async function queryLedger(input: LedgerQueryInput, orgScope: OrgScopeInput) {
  const { classHourId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where = { classHourId, ...nestedOrgWhere(orgScope, "classHour") };
  const [data, total] = await Promise.all([
    prisma.classHourLedger.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
    }),
    prisma.classHourLedger.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

// ========== 待审核调整查询 ==========

/** 查询待审核调整列表（ClassHourAdjust 无直列 → campus.organizationId 嵌套过滤） */
export async function queryPendingAdjusts(orgScope: OrgScopeInput, campusId?: string) {
  const where: Record<string, unknown> = { status: 1, ...nestedOrgWhere(orgScope, "campus") };
  if (campusId) where.campusId = campusId;

  return prisma.classHourAdjust.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      student: { select: { id: true, name: true } },
      classHour: {
        select: {
          id: true,
          periodRemains: true,
          course: { select: { name: true } },
        },
      },
    },
  });
}
