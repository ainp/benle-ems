/**
 * 校英 SchoolIn — 销售校友查询 service
 *
 * 业务定位：
 *   销售在自己学生列表里通常受行级过滤限制（只看 lead.salesUserId = self），但 SchoolIn
 *   是「跨校区跨销售」的同校同班关系查询，**显式 bypass 销售行级过滤**。本 service 的
 *   所有出口都不接受 salesUserId 参数，调用方也无需关心。
 *
 * 三个出口：
 *   1. listSchools(input)           — 列出 SchoolDict（按销售校区先排）
 *   2. listClassesBySchool(input)   — 列出某学校所有班级（含「未识别班级」桶）
 *   3. listClassmates(input)        — 核心：同班同学 + 同校其他班 两段返回
 *
 * 字段白名单（StudentBrief）：
 *   - id / name / grade(原文) / schoolClass(原文) / normalizedGrade / normalizedClassNo
 *   - campusName / salesUserNickname
 *   - 显式不返回：mobile / parentName / parentMobile / 任何 PII
 */

import { Prisma } from "@prisma/client";
import { buildOrgScopeClause, withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import { prisma } from "@/lib/prisma";
import { gradeLabel } from "@/lib/school-class-normalize";

export interface StudentBrief {
  id: string;
  name: string;
  grade: string | null;
  schoolClass: string | null;
  normalizedGrade: number | null;
  normalizedClassNo: number | null;
  campusName: string;
  salesUserNickname: string | null;
}

export interface SchoolItem {
  schoolDictId: string;
  name: string;
  level: string;
  city: string;
  district: string;
  studentCount: number;
  /** 是否在销售自己校区生源里出现（用于 UI 优先排序） */
  inOwnCampus: boolean;
}

export interface ClassItem {
  /** 归一化年级；null 表示「未识别」桶 */
  normalizedGrade: number | null;
  /** 归一化班号；null 表示「未识别」桶 */
  normalizedClassNo: number | null;
  /** 显示用班级标签（如「三年级 2 班」/「未识别班级」） */
  label: string;
  studentCount: number;
}

// ============================================================================
// 出口 1：列出销售可选学校
// ============================================================================
export async function listSchools(input: {
  /** 当前用户的校区 ID 列表，用于优先排序 */
  userCampusIds: string[];
  city?: string;
  district?: string;
  level?: string;
  keyword?: string;
  page: number;
  pageSize: number;
  /** M2.2-ii 加盟模式：学生计数仅看本人可见 Organization 的数据（跨校区跨销售但不跨 org） */
  orgScope: OrgScopeInput;
}): Promise<{ data: SchoolItem[]; total: number }> {
  const { userCampusIds, city, district, level, keyword, page, pageSize, orgScope } = input;
  const orgClause = buildOrgScopeClause(orgScope, (ids) => Prisma.sql`AND s."organizationId" IN (${Prisma.join(ids)})`);

  const where: Prisma.SchoolDictWhereInput = { status: 1 };
  if (city) where.city = city;
  if (district) where.district = district;
  if (level) where.level = level;
  if (keyword) where.name = { contains: keyword, mode: "insensitive" };

  // TODO(scale): counts 当前是全表 GROUP BY；当 SchoolDict 总量 > 5k 时应改用 schoolDictId IN
  // (allSchools.map(s=>s.id)) 缩小扫描（需先跑 allSchools 后再 raw SQL，会变两阶段串行）
  const [counts, ownCampusSchools, allSchools] = await Promise.all([
    prisma.$queryRaw<{ schoolDictId: string; count: bigint }[]>`
      SELECT cs."schoolDictId", COUNT(DISTINCT s.id)::bigint AS count
      FROM students s
      JOIN student_details sd ON s.id = sd."studentId"
      JOIN campus_schools cs ON sd."campusSchoolId" = cs.id
      WHERE s."deletedAt" IS NULL
        ${orgClause}
      GROUP BY cs."schoolDictId"
    `,
    userCampusIds.length
      ? prisma.campusSchool.findMany({
          where: { campusId: { in: userCampusIds } },
          select: { schoolDictId: true },
        })
      : Promise.resolve([] as { schoolDictId: string }[]),
    prisma.schoolDict.findMany({
      where,
      select: { id: true, name: true, level: true, city: true, district: true, sort: true },
    }),
  ]);
  const countMap = new Map<string, number>(counts.map((r) => [r.schoolDictId, Number(r.count)]));
  const ownSchoolDictIds = new Set(ownCampusSchools.map((c) => c.schoolDictId));

  const merged = allSchools
    .map((s) => ({
      schoolDictId: s.id,
      name: s.name,
      level: s.level,
      city: s.city,
      district: s.district,
      studentCount: countMap.get(s.id) ?? 0,
      inOwnCampus: ownSchoolDictIds.has(s.id),
      _sort: s.sort,
    }))
    .sort((a, b) => {
      if (a.inOwnCampus !== b.inOwnCampus) return a.inOwnCampus ? -1 : 1;
      if (a.studentCount !== b.studentCount) return b.studentCount - a.studentCount;
      if (a._sort !== b._sort) return a._sort - b._sort;
      return a.name.localeCompare(b.name, "zh-CN");
    });

  const total = merged.length;
  const data = merged
    .slice((page - 1) * pageSize, page * pageSize)
    .map(({ _sort, ...rest }) => rest);

  return { data, total };
}

// ============================================================================
// 出口 2：列出某学校所有班级
// ============================================================================
export async function listClassesBySchool(input: {
  schoolDictId: string;
  orgScope: OrgScopeInput;
}): Promise<{ data: ClassItem[] }> {
  const { schoolDictId, orgScope } = input;
  const orgClause = buildOrgScopeClause(orgScope, (ids) => Prisma.sql`AND s."organizationId" IN (${Prisma.join(ids)})`);

  const rows = await prisma.$queryRaw<
    { normalizedGrade: number | null; normalizedClassNo: number | null; count: bigint }[]
  >`
    SELECT sd."normalizedGrade", sd."normalizedClassNo", COUNT(DISTINCT s.id)::bigint AS count
    FROM students s
    JOIN student_details sd ON s.id = sd."studentId"
    JOIN campus_schools cs ON sd."campusSchoolId" = cs.id
    WHERE s."deletedAt" IS NULL AND cs."schoolDictId" = ${schoolDictId}
      ${orgClause}
    GROUP BY sd."normalizedGrade", sd."normalizedClassNo"
  `;

  let unrecognized = 0;
  const recognized: ClassItem[] = [];
  for (const r of rows) {
    const count = Number(r.count);
    if (r.normalizedGrade === null || r.normalizedClassNo === null) {
      unrecognized += count;
      continue;
    }
    recognized.push({
      normalizedGrade: r.normalizedGrade,
      normalizedClassNo: r.normalizedClassNo,
      label: `${gradeLabel(r.normalizedGrade)} ${r.normalizedClassNo} 班`,
      studentCount: count,
    });
  }

  recognized.sort((a, b) => {
    if (a.normalizedGrade !== b.normalizedGrade) {
      return (a.normalizedGrade ?? 99) - (b.normalizedGrade ?? 99);
    }
    return (a.normalizedClassNo ?? 99) - (b.normalizedClassNo ?? 99);
  });

  if (unrecognized > 0) {
    recognized.push({
      normalizedGrade: null,
      normalizedClassNo: null,
      label: "未识别班级",
      studentCount: unrecognized,
    });
  }

  return { data: recognized };
}

// ============================================================================
// 出口 3：列出同班同学 + 同校其他班学生（两段返回）
// ============================================================================
export async function listClassmates(input: {
  schoolDictId: string;
  /** 参照班级的归一化年级；null 表示参照「未识别」桶（此时 otherClasses 段为空） */
  grade: number | null;
  /** 参照班级的归一化班号 */
  classNo: number | null;
  /** otherClasses 段分页（sameClass 段一次性返回，因为通常 < 50 人） */
  page: number;
  pageSize: number;
  /**
   * M2.5 批 5：组织范围。SchoolIn 在多 org 下收敛为「突破销售个人行级、但不越 org 边界」——
   * 销售看本 org 跨校区同学，看不到别家加盟商。Student 有 organizationId 直列，withOrgScope
   * 顶层注入即可。修前本函数对全 org 敞开（批 1 只给 listSchools/listClassesBySchool 加了 scope）。
   */
  orgScope: OrgScopeInput;
}): Promise<{
  sameClass: StudentBrief[];
  otherClasses: StudentBrief[];
  sameClassTotal: number;
  otherClassesTotal: number;
}> {
  const { schoolDictId, grade, classNo, page, pageSize, orgScope } = input;

  const sameClassWhere = withOrgScope(
    {
      deletedAt: null,
      detail: {
        campusSchool: { schoolDictId },
        normalizedGrade: grade,
        normalizedClassNo: classNo,
      },
    },
    orgScope,
  );

  const [sameClassRows, sameClassTotal] = await Promise.all([
    prisma.student.findMany({
      where: sameClassWhere,
      // 巨班级（>200）兜底，避免一次性灌爆
      take: 200,
      orderBy: [{ name: "asc" }],
      select: studentBriefSelect,
    }),
    prisma.student.count({ where: sameClassWhere }),
  ]);

  // 参照「未识别」桶时不展开同校其他班（语义模糊会产生噪声）
  let otherRows: StudentRow[] = [];
  let otherTotal = 0;
  if (grade !== null && classNo !== null) {
    // 必须显式 OR + IS NULL — PG 三值逻辑下 NOT(NULL=x AND ...) 是 UNKNOWN，
    // 简单的 NOT-AND 会把未识别学生从结果中误删（等价于 PG 的 IS DISTINCT FROM）。
    // TODO(perf): 嵌套 OR 在 relation filter 上可能降级 SeqScan，数据量起来后改 raw SQL
    const otherWhere = withOrgScope(
      {
        deletedAt: null,
        detail: {
          campusSchool: { schoolDictId },
          OR: [
            { normalizedGrade: { not: grade } },
            { normalizedGrade: null },
            { normalizedClassNo: { not: classNo } },
            { normalizedClassNo: null },
          ],
        },
      },
      orgScope,
    );
    [otherRows, otherTotal] = await Promise.all([
      prisma.student.findMany({
        where: otherWhere,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [
          { detail: { normalizedGrade: "asc" } },
          { detail: { normalizedClassNo: "asc" } },
          { name: "asc" },
        ],
        select: studentBriefSelect,
      }),
      prisma.student.count({ where: otherWhere }),
    ]);
  }

  return {
    sameClass: sameClassRows.map(toStudentBrief),
    otherClasses: otherRows.map(toStudentBrief),
    sameClassTotal,
    otherClassesTotal: otherTotal,
  };
}

const studentBriefSelect = {
  id: true,
  name: true,
  campus: { select: { name: true } },
  detail: {
    select: {
      grade: true,
      schoolClass: true,
      normalizedGrade: true,
      normalizedClassNo: true,
    },
  },
  lead: { select: { salesUser: { select: { nickname: true } } } },
} satisfies Prisma.StudentSelect;

type StudentRow = Prisma.StudentGetPayload<{ select: typeof studentBriefSelect }>;

function toStudentBrief(s: StudentRow): StudentBrief {
  return {
    id: s.id,
    name: s.name,
    grade: s.detail?.grade ?? null,
    schoolClass: s.detail?.schoolClass ?? null,
    normalizedGrade: s.detail?.normalizedGrade ?? null,
    normalizedClassNo: s.detail?.normalizedClassNo ?? null,
    campusName: s.campus?.name ?? "—",
    salesUserNickname: s.lead?.salesUser?.nickname ?? null,
  };
}
