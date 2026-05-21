/**
 * P2.7 学员资产负债表（校区汇总）。
 *
 * 累计到今天的快照，不接受时间范围：
 *   预收余额 = ClassHour.tuitionRemains sum（按 classHour.campusId）
 *   累计已确认收入 = ClassHourLedger ATTENDANCE × unitPrice（按 classHour.campusId，全期累计）
 *   累计已退费 = Refund.status=10 refundPrice sum（按 refund.campusId）
 *   在读学生数 = ClassStudent.status=1 distinct studentId（按 class.campusId，SQL 直接 distinct）
 *   ARPU = 累计确认收入 / 在读学生数
 *
 * 行级过滤（B1 修复）：campusId 入参由 route 层的 resolveCampusFilter 解出，
 *   传入则单校区，super_admin 不传则全公司。
 */

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { buildOrgScopeClause, withOrgScope, type OrgScopeInput } from "@/lib/org-scope";

export interface BalanceSheetRow {
  campusId: string;
  campusName: string;
  activeStudentCount: number;
  deferredRevenue: number;
  earnedRevenue: number;
  refundedAmount: number;
  arpu: number;
}

export async function getCampusBalanceSheet(campusId: string | undefined, orgScope: OrgScopeInput): Promise<BalanceSheetRow[]> {
  const campuses = await prisma.campus.findMany({
    where: withOrgScope({ status: 1, ...(campusId ? { id: campusId } : {}) }, orgScope),
    select: { id: true, name: true },
  });
  if (campuses.length === 0) return [];

  const campusIdFilter = campusId ? Prisma.sql`AND ch."campusId" = ${campusId}` : Prisma.empty;
  const orgClauseCh = buildOrgScopeClause(orgScope, (ids) => Prisma.sql`AND ch."organizationId" IN (${Prisma.join(ids)})`);
  const orgClauseClass = buildOrgScopeClause(orgScope, (ids) => Prisma.sql`AND c."organizationId" IN (${Prisma.join(ids)})`);

  const [deferredAgg, refundAgg, studentRows, earnedRows] = await Promise.all([
    prisma.classHour.groupBy({
      by: ["campusId"],
      where: withOrgScope({ deprecated: false, ...(campusId ? { campusId } : {}) }, orgScope),
      _sum: { tuitionRemains: true },
    }),
    prisma.refund.groupBy({
      by: ["campusId"],
      where: withOrgScope({ status: 10, campusId: campusId ? campusId : { not: null } }, orgScope),
      _sum: { refundPrice: true },
    }),
    prisma.$queryRaw<Array<{ campusId: string; activeStudentCount: bigint }>>(Prisma.sql`
      SELECT c."campusId" AS "campusId",
             COUNT(DISTINCT cs."studentId")::bigint AS "activeStudentCount"
      FROM class_students cs
      INNER JOIN classes c ON c.id = cs."classId"
      WHERE cs.status = 1
        AND c."deletedAt" IS NULL
        ${campusId ? Prisma.sql`AND c."campusId" = ${campusId}` : Prisma.empty}
        ${orgClauseClass}
      GROUP BY c."campusId"
    `),
    prisma.$queryRaw<Array<{ campusId: string; earned: bigint }>>(Prisma.sql`
      SELECT ch."campusId" AS "campusId",
             COALESCE(SUM((-l.delta) * ch."unitPrice"), 0)::bigint AS earned
      FROM class_hour_ledger l
      INNER JOIN class_hours ch ON ch.id = l."classHourId"
      WHERE l."entryType" = 'ATTENDANCE'::"LedgerEntryType"
        AND l.delta < 0
        AND ch.deprecated = false
        ${campusIdFilter}
        ${orgClauseCh}
      GROUP BY ch."campusId"
    `),
  ]);

  const deferredMap = new Map(deferredAgg.map((r) => [r.campusId, r._sum.tuitionRemains ?? 0]));
  const refundMap = new Map(refundAgg.map((r) => [r.campusId ?? "", r._sum.refundPrice ?? 0]));
  const studentMap = new Map(studentRows.map((r) => [r.campusId, Number(r.activeStudentCount)]));
  const earnedMap = new Map(earnedRows.map((r) => [r.campusId, Number(r.earned)]));

  return campuses
    .map((c) => {
      const activeStudentCount = studentMap.get(c.id) ?? 0;
      const earnedRevenue = earnedMap.get(c.id) ?? 0;
      return {
        campusId: c.id,
        campusName: c.name,
        activeStudentCount,
        deferredRevenue: deferredMap.get(c.id) ?? 0,
        earnedRevenue,
        refundedAmount: refundMap.get(c.id) ?? 0,
        arpu: activeStudentCount > 0 ? Math.round(earnedRevenue / activeStudentCount) : 0,
      };
    })
    .sort((a, b) => b.deferredRevenue - a.deferredRevenue);
}
