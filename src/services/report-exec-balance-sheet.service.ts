/**
 * P2.7 学员资产负债表（校区汇总）。
 *
 * 累计到今天的快照，不接受时间范围：
 *   预收余额 = ClassHour.tuitionRemains sum（按 classHour.campusId）
 *   累计已确认收入 = ClassHourLedger ATTENDANCE × unitPrice（按 classHour.campusId，全期累计）
 *   累计已退费 = Refund.status=10 refundPrice sum（按 refund.campusId）
 *   在读学生数 = ClassStudent.status=1 distinct studentId（按 class.campusId）
 *   ARPU = 累计确认收入 / 在读学生数
 */

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";

export interface BalanceSheetRow {
  campusId: string;
  campusName: string;
  activeStudentCount: number;
  deferredRevenue: number;
  earnedRevenue: number;
  refundedAmount: number;
  arpu: number;
}

export async function getCampusBalanceSheet(): Promise<BalanceSheetRow[]> {
  const campuses = await prisma.campus.findMany({ where: { status: 1 }, select: { id: true, name: true } });
  if (campuses.length === 0) return [];

  const [deferredAgg, refundAgg, studentAgg, earnedRows] = await Promise.all([
    prisma.classHour.groupBy({
      by: ["campusId"],
      where: { deprecated: false },
      _sum: { tuitionRemains: true },
    }),
    prisma.refund.groupBy({
      by: ["campusId"],
      where: { status: 10, campusId: { not: null } },
      _sum: { refundPrice: true },
    }),
    prisma.classStudent.findMany({
      where: { status: 1, class: { deletedAt: null } },
      select: { studentId: true, class: { select: { campusId: true } } },
    }),
    prisma.$queryRaw<Array<{ campusId: string; earned: bigint }>>(Prisma.sql`
      SELECT ch."campusId" AS "campusId",
             COALESCE(SUM((-l.delta) * ch."unitPrice"), 0)::bigint AS earned
      FROM class_hour_ledger l
      INNER JOIN class_hours ch ON ch.id = l."classHourId"
      WHERE l."entryType" = 'ATTENDANCE'::"LedgerEntryType"
        AND l.delta < 0
        AND ch.deprecated = false
      GROUP BY ch."campusId"
    `),
  ]);

  const deferredMap = new Map(deferredAgg.map((r) => [r.campusId, r._sum.tuitionRemains ?? 0]));
  const refundMap = new Map(refundAgg.map((r) => [r.campusId ?? "", r._sum.refundPrice ?? 0]));
  const earnedMap = new Map(earnedRows.map((r) => [r.campusId, Number(r.earned)]));

  // 在读学生数：按校区独立学生 distinct
  const campusStudents = new Map<string, Set<string>>();
  for (const cs of studentAgg) {
    if (!cs.class) continue;
    const set = campusStudents.get(cs.class.campusId) ?? new Set<string>();
    set.add(cs.studentId);
    campusStudents.set(cs.class.campusId, set);
  }

  return campuses
    .map((c) => {
      const activeStudentCount = campusStudents.get(c.id)?.size ?? 0;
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
