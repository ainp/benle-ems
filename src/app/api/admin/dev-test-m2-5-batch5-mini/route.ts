import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

import {
  listSchools,
  listClassesBySchool,
  listClassmates,
} from "@/services/schoolin.service";

interface CaseResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

const TAG = "__M25B5_MINI_";

/**
 * M2.5 批 5 dev-test：SchoolIn 三出口跨 org 隔离（重点验 listClassmates 的 P0 修复）。
 *
 * 数据布局：orgA / orgB 各 1 campus，**共用同一所 SchoolDict（同校）**，各 2 学生（同班 + 另一班）。
 * 修前 listClassmates 对全 org 敞开 → aCtx 能看到 orgB 学生；修后 aCtx 只见本 org。
 */
async function handlePost(_req: NextRequest, ctx: AuthContext) {
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (dbUrl.includes("ems_prod")) {
    return forbidden("dev-only 测试端点（检测到 prod DATABASE_URL）");
  }
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅 super_admin 可调用");
  }

  const cases: CaseResult[] = [];
  const push = (name: string, expected: unknown, actual: unknown, ok: boolean) => {
    cases.push({ name, expected: String(expected), actual: String(actual), ok });
  };

  let orgA: { id: string } | null = null;
  let orgB: { id: string } | null = null;
  let campusA: { id: string } | null = null;
  let campusB: { id: string } | null = null;
  let schoolDict: { id: string } | null = null;
  let csA: { id: string } | null = null;
  let csB: { id: string } | null = null;
  const studentIds: string[] = [];

  const ts = Date.now();

  try {
    // ====== org + campus ======
    orgA = await prisma.organization.create({
      data: { name: `${TAG}OrgA_${ts}`, code: `${TAG}A_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    orgB = await prisma.organization.create({
      data: { name: `${TAG}OrgB_${ts}`, code: `${TAG}B_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    campusA = await prisma.campus.create({
      data: { name: `${TAG}CA_${ts}`, organizationId: orgA.id, status: 1 },
      select: { id: true },
    });
    campusB = await prisma.campus.create({
      data: { name: `${TAG}CB_${ts}`, organizationId: orgB.id, status: 1 },
      select: { id: true },
    });

    // ====== 共用 SchoolDict（同校，name 含 ts 避开 @@unique([city,name,level])）======
    schoolDict = await prisma.schoolDict.create({
      data: { name: `${TAG}School_${ts}`, level: "小学", city: "珠海", district: "香洲区", status: 1 },
      select: { id: true },
    });
    csA = await prisma.campusSchool.create({
      data: { campusId: campusA.id, schoolDictId: schoolDict.id },
      select: { id: true },
    });
    csB = await prisma.campusSchool.create({
      data: { campusId: campusB.id, schoolDictId: schoolDict.id },
      select: { id: true },
    });

    // ====== 学生：A1/A2（orgA 同班/另一班）、B1/B2（orgB 同班/另一班）======
    const mkStudent = async (
      label: string,
      campusId: string,
      campusSchoolId: string,
      grade: number,
      classNo: number,
    ) => {
      const s = await prisma.student.create({
        data: {
          name: `${TAG}${label}_${ts}`,
          campusId,
          detail: {
            create: { campusSchoolId, grade: "一年级", schoolClass: `${classNo}班`, normalizedGrade: grade, normalizedClassNo: classNo },
          },
        },
        select: { id: true, organizationId: true },
      });
      studentIds.push(s.id);
      return s;
    };
    const sA1 = await mkStudent("A1", campusA.id, csA.id, 1, 1);
    const sA2 = await mkStudent("A2", campusA.id, csA.id, 1, 2);
    const sB1 = await mkStudent("B1", campusB.id, csB.id, 1, 1);
    const sB2 = await mkStudent("B2", campusB.id, csB.id, 1, 2);

    // ====== 前置健康检查：Extension 是否把 organizationId 从 campusId 派生（否则后续 org 过滤无意义）======
    push("Case0 学生 organizationId 由 Extension 派生", `${orgA.id}/${orgB.id}`, `${sA1.organizationId}/${sB1.organizationId}`, sA1.organizationId === orgA.id && sB1.organizationId === orgB.id);

    // ====== 三种 ctx ======
    const superScope = { orgIds: [], orgScopeAll: true };
    const aScope = { orgIds: [orgA.id], orgScopeAll: false };
    const fakeScope = { orgIds: ["fake-org-id-xxx"], orgScopeAll: false };

    // ========== listSchools ==========
    const schoolsSuper = await listSchools({ userCampusIds: [], page: 1, pageSize: 200, orgScope: superScope });
    const sSuper = schoolsSuper.data.find((s) => s.schoolDictId === schoolDict!.id);
    push("Case1 listSchools(super) 学生计数=4", "4", String(sSuper?.studentCount), sSuper?.studentCount === 4);

    const schoolsA = await listSchools({ userCampusIds: [], page: 1, pageSize: 200, orgScope: aScope });
    const sA = schoolsA.data.find((s) => s.schoolDictId === schoolDict!.id);
    push("Case2 listSchools(aScope) 学生计数=2（仅 orgA）", "2", String(sA?.studentCount), sA?.studentCount === 2);

    const schoolsFake = await listSchools({ userCampusIds: [], page: 1, pageSize: 200, orgScope: fakeScope });
    const sFake = schoolsFake.data.find((s) => s.schoolDictId === schoolDict!.id);
    // fake org：该校学生计数 0（school 仍在字典里但 count=0）
    push("Case3 listSchools(fakeScope) 学生计数=0", "0", String(sFake?.studentCount ?? 0), (sFake?.studentCount ?? 0) === 0);

    // ========== listClassesBySchool ==========
    const classesSuper = await listClassesBySchool({ schoolDictId: schoolDict!.id, orgScope: superScope });
    const totalCntSuper = classesSuper.data.reduce((acc, c) => acc + c.studentCount, 0);
    push("Case4 listClassesBySchool(super) 总人数=4", "4", String(totalCntSuper), totalCntSuper === 4);

    const classesA = await listClassesBySchool({ schoolDictId: schoolDict!.id, orgScope: aScope });
    const totalCntA = classesA.data.reduce((acc, c) => acc + c.studentCount, 0);
    push("Case5 listClassesBySchool(aScope) 总人数=2", "2", String(totalCntA), totalCntA === 2);

    const classesFake = await listClassesBySchool({ schoolDictId: schoolDict!.id, orgScope: fakeScope });
    const totalCntFake = classesFake.data.reduce((acc, c) => acc + c.studentCount, 0);
    push("Case6 listClassesBySchool(fakeScope) 总人数=0", "0", String(totalCntFake), totalCntFake === 0);

    // ========== listClassmates（P0 核心）：参照「一年级 1 班」==========
    const cmSuper = await listClassmates({ schoolDictId: schoolDict!.id, grade: 1, classNo: 1, page: 1, pageSize: 50, orgScope: superScope });
    const superSameIds = cmSuper.sameClass.map((s) => s.id);
    const superOtherIds = cmSuper.otherClasses.map((s) => s.id);
    push("Case7 listClassmates(super) sameClass 含 A1+B1", "true", `${superSameIds.includes(sA1.id)}&&${superSameIds.includes(sB1.id)}`, superSameIds.includes(sA1.id) && superSameIds.includes(sB1.id));
    push("Case8 listClassmates(super) otherClasses 含 A2+B2", "true", `${superOtherIds.includes(sA2.id)}&&${superOtherIds.includes(sB2.id)}`, superOtherIds.includes(sA2.id) && superOtherIds.includes(sB2.id));

    const cmA = await listClassmates({ schoolDictId: schoolDict!.id, grade: 1, classNo: 1, page: 1, pageSize: 50, orgScope: aScope });
    const aSameIds = cmA.sameClass.map((s) => s.id);
    const aOtherIds = cmA.otherClasses.map((s) => s.id);
    // P0 回归守卫：aScope 同班只见 A1，绝不见 B1
    push("Case9 listClassmates(aScope) sameClass 含 A1 不含 B1（P0 回归）", "true/false", `${aSameIds.includes(sA1.id)}/${aSameIds.includes(sB1.id)}`, aSameIds.includes(sA1.id) && !aSameIds.includes(sB1.id));
    push("Case10 listClassmates(aScope) otherClasses 含 A2 不含 B2（P0 回归）", "true/false", `${aOtherIds.includes(sA2.id)}/${aOtherIds.includes(sB2.id)}`, aOtherIds.includes(sA2.id) && !aOtherIds.includes(sB2.id));
    push("Case11 listClassmates(aScope) 计数 same=1 other=1", "1/1", `${cmA.sameClassTotal}/${cmA.otherClassesTotal}`, cmA.sameClassTotal === 1 && cmA.otherClassesTotal === 1);

    const cmFake = await listClassmates({ schoolDictId: schoolDict!.id, grade: 1, classNo: 1, page: 1, pageSize: 50, orgScope: fakeScope });
    push("Case12 listClassmates(fakeScope) 全空", "0/0", `${cmFake.sameClassTotal}/${cmFake.otherClassesTotal}`, cmFake.sameClassTotal === 0 && cmFake.otherClassesTotal === 0);

    const allOk = cases.every((c) => c.ok);
    const summary = allOk
      ? "🎉 M2.5 批 5（mini/SchoolIn org 隔离）dev 全部断言通过"
      : `❌ 有 ${cases.filter((c) => !c.ok).length} 项失败`;

    return success({ summary, total: cases.length, passed: cases.filter((c) => c.ok).length, cases });
  } catch (e) {
    return serverError(e, "dev-test 执行异常");
  } finally {
    try {
      if (studentIds.length > 0) {
        await prisma.studentDetail.deleteMany({ where: { studentId: { in: studentIds } } });
        await prisma.student.deleteMany({ where: { id: { in: studentIds } } });
      }
      const csIds = [csA?.id, csB?.id].filter((x): x is string => !!x);
      if (csIds.length > 0) await prisma.campusSchool.deleteMany({ where: { id: { in: csIds } } });
      if (schoolDict) await prisma.schoolDict.delete({ where: { id: schoolDict.id } }).catch(() => null);
      if (campusA) await prisma.campus.delete({ where: { id: campusA.id } }).catch(() => null);
      if (campusB) await prisma.campus.delete({ where: { id: campusB.id } }).catch(() => null);
      if (orgA) await prisma.organization.delete({ where: { id: orgA.id } }).catch(() => null);
      if (orgB) await prisma.organization.delete({ where: { id: orgB.id } }).catch(() => null);
    } catch (cleanupErr) {
      console.error("[dev-test-m2-5-batch5-mini cleanup]", cleanupErr);
    }
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
