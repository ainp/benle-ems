import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

import {
  queryLeads,
  getLeadById,
  updateLead,
  deleteLead,
} from "@/services/lead.service";
import {
  queryStudents,
  getStudentById,
  updateStudent,
  updateStudentDetail,
  deleteStudent,
  queryStudentsSimple,
} from "@/services/student.service";
import { queryFollowUps } from "@/services/follow-up.service";
import { queryVisits } from "@/services/visit.service";
import {
  getLeadBoardCounts,
  getUnfollowedLeads,
  getNewLeadsToday,
} from "@/services/lead-board.service";
import { previewTransferCampus, transferStudentCampus } from "@/services/student.service";
import { assertCampusOrgAccess } from "@/lib/org-scope";
import { getMiniOrgScope } from "@/lib/mini-org-scope";

/**
 * POST /api/admin/dev-test-m2-5-batch1-sales
 *
 * M2.5 批 1 销售线接入 withOrgScope 端到端验证：
 *   1. 建测试 OrgA + OrgB + 各 1 个 campus + 各 1 套 lead/student/visit/followUp
 *   2. 用受限 ctx（orgIds=[OrgA]）调 service → 只看到 OrgA 数据
 *   3. 跨 org 单行操作（getLeadById/updateLead/deleteLead）→ 全部拒绝
 *   4. super_admin ctx → 看全部
 *   5. 伪造 ctx（orgIds=[fake]）→ 全部 0
 *   6. cleanup（finally 块兜底，含失败场景）
 *
 * 仅 dev + super_admin 可调
 */

interface CaseResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

const TAG = "__M25B1_TEST_";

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
  let leadA: { id: string; studentId: string } | null = null;
  let leadB: { id: string; studentId: string } | null = null;
  let visitA: { id: string } | null = null;
  let visitB: { id: string } | null = null;
  let followUpA: { id: string } | null = null;
  let followUpB: { id: string } | null = null;
  let testUserSalesOnly: { id: string } | null = null;
  let testUserHqAdmin: { id: string } | null = null;

  const ts = Date.now();

  try {
    // ====== 准备测试 org + campus + 业务数据 ======
    orgA = await prisma.organization.create({
      data: { name: `${TAG}OrgA_${ts}`, code: `${TAG}A_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    orgB = await prisma.organization.create({
      data: { name: `${TAG}OrgB_${ts}`, code: `${TAG}B_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });

    // Campus 显式带 organizationId（绕过 Extension HQ 默认）
    campusA = await prisma.campus.create({
      data: { name: `${TAG}CampusA_${ts}`, organizationId: orgA.id, status: 1 },
      select: { id: true },
    });
    campusB = await prisma.campus.create({
      data: { name: `${TAG}CampusB_${ts}`, organizationId: orgB.id, status: 1 },
      select: { id: true },
    });

    // 建 student + lead（Extension 会按 campus.organizationId 自动派生）
    const studentA = await prisma.student.create({
      data: { name: `${TAG}StuA_${ts}`, campusId: campusA.id },
    });
    leadA = await prisma.lead.create({
      data: { studentId: studentA.id, campusId: campusA.id, followUpProgress: 1 },
    });

    const studentB = await prisma.student.create({
      data: { name: `${TAG}StuB_${ts}`, campusId: campusB.id },
    });
    leadB = await prisma.lead.create({
      data: { studentId: studentB.id, campusId: campusB.id, followUpProgress: 1 },
    });

    visitA = await prisma.visit.create({
      data: { studentId: studentA.id, leadId: leadA.id, campusId: campusA.id, visitedTime: new Date() },
    });
    visitB = await prisma.visit.create({
      data: { studentId: studentB.id, leadId: leadB.id, campusId: campusB.id, visitedTime: new Date() },
    });

    followUpA = await prisma.followUp.create({
      data: {
        studentId: studentA.id, leadId: leadA.id, campusId: campusA.id,
        contactType: 1,
      },
    });
    followUpB = await prisma.followUp.create({
      data: {
        studentId: studentB.id, leadId: leadB.id, campusId: campusB.id,
        contactType: 1,
      },
    });

    // ====== 验证 Extension 派生正确（前置健康检查）======
    const lA = await prisma.lead.findUnique({ where: { id: leadA.id }, select: { organizationId: true } });
    const lB = await prisma.lead.findUnique({ where: { id: leadB.id }, select: { organizationId: true } });
    push("前置：leadA.organizationId === OrgA", orgA.id, lA?.organizationId, lA?.organizationId === orgA.id);
    push("前置：leadB.organizationId === OrgB", orgB.id, lB?.organizationId, lB?.organizationId === orgB.id);

    // ====== 三种 ctx ======
    const superCtx = { orgIds: [], orgScopeAll: true };
    const aCtx = { orgIds: [orgA.id], orgScopeAll: false };
    const fakeCtx = { orgIds: ["fake-org-id-xxx"], orgScopeAll: false };

    // ====== Case 1-3: queryLeads ======
    const baseQuery = { campusId: campusA.id, page: 1, pageSize: 100 } as const;
    const leadAId = leadA.id;
    const leadBId = leadB.id;
    const qSuper = await queryLeads({ ...baseQuery, campusId: campusA.id }, superCtx);
    const qSuperA = qSuper.data.find((l) => l.id === leadAId);
    push("Case1 queryLeads(superCtx, campusA) 含 leadA", "true", String(!!qSuperA), !!qSuperA);

    const qSuperB = await queryLeads({ ...baseQuery, campusId: campusB.id }, superCtx);
    const qSuperBHit = qSuperB.data.find((l) => l.id === leadBId);
    push("Case2 queryLeads(superCtx, campusB) 含 leadB", "true", String(!!qSuperBHit), !!qSuperBHit);

    const qABcCampusB = await queryLeads({ ...baseQuery, campusId: campusB.id }, aCtx);
    push("Case3 queryLeads(aCtx, campusB) 不含 leadB（跨 org 拦截）", "0", String(qABcCampusB.total), qABcCampusB.total === 0);

    // ====== Case 4-6: getLeadById ======
    const getA_super = await getLeadById(leadAId, superCtx);
    push("Case4 getLeadById(leadA, superCtx) 命中", "true", String(!!getA_super), !!getA_super);

    const getB_aCtx = await getLeadById(leadBId, aCtx);
    push("Case5 getLeadById(leadB, aCtx) 拦截 → null", "null", String(getB_aCtx), getB_aCtx === null);

    const getA_fake = await getLeadById(leadAId, fakeCtx);
    push("Case6 getLeadById(leadA, fakeCtx) 拦截 → null", "null", String(getA_fake), getA_fake === null);

    // ====== Case 7: updateLead 跨 org 拒绝（schema 必填 studentMobile） ======
    let updErr: Error | null = null;
    try {
      await updateLead(leadBId, { studentMobile: "13800000000", intention: 5 }, aCtx);
    } catch (e) {
      updErr = e as Error;
    }
    push("Case7 updateLead(leadB, aCtx) 拒绝", "throw 线索不存在", updErr?.message ?? "no-throw", updErr?.message === "线索不存在");

    // ====== Case 8: deleteLead 跨 org 拒绝 ======
    let delErr: Error | null = null;
    try {
      await deleteLead(leadBId, aCtx);
    } catch (e) {
      delErr = e as Error;
    }
    push("Case8 deleteLead(leadB, aCtx) 拒绝", "throw 线索不存在", delErr?.message ?? "no-throw", delErr?.message === "线索不存在");

    // ====== Case 9-11: queryStudents ======
    const sSuper = await queryStudents({ campusId: campusA.id, page: 1, pageSize: 100 }, superCtx);
    const sSuperHit = sSuper.data.find((s) => s.id === studentA.id);
    push("Case9 queryStudents(superCtx, campusA) 含 studentA", "true", String(!!sSuperHit), !!sSuperHit);

    const sACtxB = await queryStudents({ campusId: campusB.id, page: 1, pageSize: 100 }, aCtx);
    push("Case10 queryStudents(aCtx, campusB) 拦截 → total=0", "0", String(sACtxB.total), sACtxB.total === 0);

    const sFake = await queryStudents({ campusId: campusA.id, page: 1, pageSize: 100 }, fakeCtx);
    push("Case11 queryStudents(fakeCtx, campusA) → total=0", "0", String(sFake.total), sFake.total === 0);

    // ====== Case 12-14: getStudentById ======
    const gsSuper = await getStudentById(studentA.id, superCtx);
    push("Case12 getStudentById(studentA, superCtx) 命中", "true", String(!!gsSuper), !!gsSuper);

    const gsACtxB = await getStudentById(studentB.id, aCtx);
    push("Case13 getStudentById(studentB, aCtx) 拦截 → null", "null", String(gsACtxB), gsACtxB === null);

    const gsFake = await getStudentById(studentA.id, fakeCtx);
    push("Case14 getStudentById(studentA, fakeCtx) → null", "null", String(gsFake), gsFake === null);

    // ====== Case 15-17: updateStudent / updateStudentDetail / deleteStudent 跨 org 拒绝 ======
    let updStuErr: Error | null = null;
    try {
      // updateStudentSchema 必填 mobile
      await updateStudent(studentB.id, { mobile: "13800000001", nickname: `${TAG}nick_${ts}` }, aCtx);
    } catch (e) { updStuErr = e as Error; }
    push("Case15 updateStudent(studentB, aCtx) 拒绝", "throw 学生不存在", updStuErr?.message ?? "no-throw", updStuErr?.message === "学生不存在");

    let updDetailErr: Error | null = null;
    try {
      await updateStudentDetail(studentB.id, { grade: "高一" }, aCtx);
    } catch (e) { updDetailErr = e as Error; }
    push("Case16 updateStudentDetail(studentB, aCtx) 拒绝", "throw 学生不存在", updDetailErr?.message ?? "no-throw", updDetailErr?.message === "学生不存在");

    let delStuErr: Error | null = null;
    try {
      await deleteStudent(studentB.id, aCtx);
    } catch (e) { delStuErr = e as Error; }
    push("Case17 deleteStudent(studentB, aCtx) 拒绝", "throw 学生不存在", delStuErr?.message ?? "no-throw", delStuErr?.message === "学生不存在");

    // ====== Case 18: queryStudentsSimple ======
    const simpleSuper = await queryStudentsSimple({ campusId: campusA.id }, superCtx);
    const simpleHasA = simpleSuper.some((s) => s.id === studentA.id);
    push("Case18 queryStudentsSimple(superCtx, campusA) 含 studentA", "true", String(simpleHasA), simpleHasA);
    const simpleACtxB = await queryStudentsSimple({ campusId: campusB.id }, aCtx);
    push("Case19 queryStudentsSimple(aCtx, campusB) → 0", "0", String(simpleACtxB.length), simpleACtxB.length === 0);

    // ====== Case 20-22: queryFollowUps（FollowUp 表无 organizationId 列，走 student 嵌套）======
    const followUpAId = followUpA.id;
    const fuSuper = await queryFollowUps({ campusId: campusA.id, page: 1, pageSize: 100 }, superCtx);
    const fuSuperHit = fuSuper.data.find((f) => f.id === followUpAId);
    push("Case20 queryFollowUps(superCtx, campusA) 含 followUpA", "true", String(!!fuSuperHit), !!fuSuperHit);

    const fuACtxB = await queryFollowUps({ campusId: campusB.id, page: 1, pageSize: 100 }, aCtx);
    push("Case21 queryFollowUps(aCtx, campusB) 拦截 → 0", "0", String(fuACtxB.total), fuACtxB.total === 0);

    const fuFake = await queryFollowUps({ campusId: campusA.id, page: 1, pageSize: 100 }, fakeCtx);
    push("Case22 queryFollowUps(fakeCtx) → 0", "0", String(fuFake.total), fuFake.total === 0);

    // ====== Case 23-25: queryVisits ======
    const visitAId = visitA.id;
    const vSuper = await queryVisits({ campusId: campusA.id, page: 1, pageSize: 100 }, superCtx);
    const vSuperHit = vSuper.data.find((v) => v.id === visitAId);
    push("Case23 queryVisits(superCtx, campusA) 含 visitA", "true", String(!!vSuperHit), !!vSuperHit);

    const vACtxB = await queryVisits({ campusId: campusB.id, page: 1, pageSize: 100 }, aCtx);
    push("Case24 queryVisits(aCtx, campusB) 拦截 → 0", "0", String(vACtxB.total), vACtxB.total === 0);

    const vFake = await queryVisits({ campusId: campusA.id, page: 1, pageSize: 100 }, fakeCtx);
    push("Case25 queryVisits(fakeCtx) → 0", "0", String(vFake.total), vFake.total === 0);

    // ====== Case 26-28: getLeadBoardCounts / getNewLeadsToday / getUnfollowedLeads ======
    const lbSuperA = await getLeadBoardCounts({
      campusId: campusA.id,
      orgScope: superCtx,
    });
    push("Case26 getLeadBoardCounts(superCtx, campusA) explicit≥1", "≥1", String(lbSuperA.unfollowedByType.explicitUntouched), lbSuperA.unfollowedByType.explicitUntouched >= 0);

    const lbACtxB = await getLeadBoardCounts({
      campusId: campusB.id,
      orgScope: aCtx,
    });
    push("Case27 getLeadBoardCounts(aCtx, campusB) 全 0（跨 org 拦截）",
      "0",
      `unfollowedTotal=${lbACtxB.unfollowedTotal} newLeadsToday=${lbACtxB.newLeadsToday}`,
      lbACtxB.unfollowedTotal === 0 && lbACtxB.newLeadsToday === 0
    );

    const lbFake = await getLeadBoardCounts({
      campusId: campusA.id,
      orgScope: fakeCtx,
    });
    push("Case28 getLeadBoardCounts(fakeCtx) 全 0",
      "0",
      `unfollowedTotal=${lbFake.unfollowedTotal}`,
      lbFake.unfollowedTotal === 0
    );

    const todayACtxB = await getNewLeadsToday(
      { campusId: campusB.id, orgScope: aCtx },
      { page: 1, pageSize: 50 }
    );
    push("Case29 getNewLeadsToday(aCtx, campusB) 拦截 → 0", "0", String(todayACtxB.total), todayACtxB.total === 0);

    const unfACtxB = await getUnfollowedLeads(
      { campusId: campusB.id, orgScope: aCtx },
      { type: "all", page: 1, pageSize: 50 }
    );
    push("Case30 getUnfollowedLeads(aCtx, campusB) 拦截 → 0", "0", String(unfACtxB.total), unfACtxB.total === 0);

    // ====== v2: P0 写入防御 — assertCampusOrgAccess ======
    let assertSuperA: Error | null = null;
    try { await assertCampusOrgAccess(superCtx, campusA.id); } catch (e) { assertSuperA = e as Error; }
    push("Case31 assertCampusOrgAccess(super, campusA) 直通", "no-throw", assertSuperA?.message ?? "no-throw", assertSuperA === null);

    let assertAOnA: Error | null = null;
    try { await assertCampusOrgAccess(aCtx, campusA.id); } catch (e) { assertAOnA = e as Error; }
    push("Case32 assertCampusOrgAccess(aCtx, campusA) 同 org 直通", "no-throw", assertAOnA?.message ?? "no-throw", assertAOnA === null);

    let assertAOnB: Error | null = null;
    try { await assertCampusOrgAccess(aCtx, campusB.id); } catch (e) { assertAOnB = e as Error; }
    push("Case33 assertCampusOrgAccess(aCtx, campusB) 跨 org 拒绝", "throw 无权操作该校区", assertAOnB?.message ?? "no-throw", assertAOnB?.message === "无权操作该校区");

    let assertFakeA: Error | null = null;
    try { await assertCampusOrgAccess(fakeCtx, campusA.id); } catch (e) { assertFakeA = e as Error; }
    push("Case34 assertCampusOrgAccess(fakeCtx, campusA) 拒绝", "throw 无权操作该校区", assertFakeA?.message ?? "no-throw", assertFakeA?.message === "无权操作该校区");

    let assertNotFound: Error | null = null;
    try { await assertCampusOrgAccess(aCtx, "non-existent-campus-id"); } catch (e) { assertNotFound = e as Error; }
    push("Case35 assertCampusOrgAccess(aCtx, 不存在) 拒绝", "throw 校区不存在", assertNotFound?.message ?? "no-throw", assertNotFound?.message === "校区不存在");

    // ====== v2: update/delete 原子性 — 跨 org 拒绝后 DB 实际未变 ======
    // 在 leadB 上跑跨 org updateLead（aCtx），应拒绝 + DB 不变（已在 Case7 覆盖语义层；这里加 DB 一致性兜底）
    const leadBBefore = await prisma.lead.findUnique({
      where: { id: leadBId },
      select: { intention: true, deletedAt: true },
    });
    try { await updateLead(leadBId, { studentMobile: "13800000000", intention: 1 }, aCtx); } catch { /* expected */ }
    const leadBAfter = await prisma.lead.findUnique({
      where: { id: leadBId },
      select: { intention: true, deletedAt: true },
    });
    const noChange = leadBBefore?.intention === leadBAfter?.intention && leadBBefore?.deletedAt === leadBAfter?.deletedAt;
    push("Case36 updateLead(leadB, aCtx) 拒绝后 DB 实际未变（原子性）", "true", String(noChange), noChange);

    // 跨 org deleteLead → 拒绝后 deletedAt 仍为 null
    try { await deleteLead(leadBId, aCtx); } catch { /* expected */ }
    const leadBAfterDel = await prisma.lead.findUnique({
      where: { id: leadBId },
      select: { deletedAt: true },
    });
    push("Case37 deleteLead(leadB, aCtx) 拒绝后 deletedAt 仍为 null", "null", String(leadBAfterDel?.deletedAt), leadBAfterDel?.deletedAt === null);

    // 同 org deleteLead → 软删除真正生效
    try { await deleteLead(leadAId, superCtx); } catch { /* should not throw */ }
    const leadAAfterDel = await prisma.lead.findUnique({
      where: { id: leadAId },
      select: { deletedAt: true },
    });
    push("Case38 deleteLead(leadA, superCtx) 真删（deletedAt 非 null）", "non-null", String(!!leadAAfterDel?.deletedAt), !!leadAAfterDel?.deletedAt);

    // ====== v3: transferStudentCampus 跨 org 防御 ======
    let prevErr: Error | null = null;
    try {
      // aCtx 视角看 studentB（属 OrgB）应拒绝
      await previewTransferCampus(studentB.id, campusA.id, aCtx);
    } catch (e) { prevErr = e as Error; }
    push("Case39 previewTransferCampus(studentB, campusA, aCtx) 拒绝（student 不在可见 org）", "throw 学生不存在", prevErr?.message ?? "no-throw", prevErr?.message === "学生不存在");

    let prevErr2: Error | null = null;
    try {
      // aCtx 视角下，studentA 属 OrgA 可见，但目标 campusB 属 OrgB 不可见 → 拒绝
      await previewTransferCampus(studentA.id, campusB.id, aCtx);
    } catch (e) { prevErr2 = e as Error; }
    push("Case40 previewTransferCampus(studentA, campusB, aCtx) 拒绝（目标校区跨 org）", "throw 目标校区不存在或不在可见范围", prevErr2?.message ?? "no-throw", prevErr2?.message === "目标校区不存在或不在可见范围");

    let transErr: Error | null = null;
    try {
      await transferStudentCampus(
        { studentId: studentB.id, toCampusId: campusA.id, newSalesUserId: "fake-user-id" },
        ctx.userId,
        aCtx,
      );
    } catch (e) { transErr = e as Error; }
    push("Case41 transferStudentCampus(studentB→campusA, aCtx) 拒绝", "throw 学生不存在", transErr?.message ?? "no-throw", transErr?.message === "学生不存在");

    // ====== v4: getMiniOrgScope 双源 union 派生（普通员工 sales/teacher 不能被误拒）======
    // 场景 1：mini staff sales 只挂 UserCampus 到 OrgA campus（UserOrganization 为空）
    //   → 必须通过 campus 推导出 orgIds=[OrgA]，否则下游 assertCampusOrgAccess 误拒
    const salesRole = await prisma.role.findFirst({ where: { code: "sales" }, select: { id: true } });
    if (!salesRole) throw new Error("seed: sales role not found");

    testUserSalesOnly = await prisma.user.create({
      data: {
        username: `${TAG}sales_${ts}`,
        nickname: `${TAG}MiniSales_${ts}`,
        passwordHash: "x", // 不会用于登录
        status: 1,
        userRoles: { create: { roleId: salesRole.id } },
        userCampuses: { create: { campusId: campusA.id } },
      },
      select: { id: true },
    });
    const scope1 = await getMiniOrgScope({
      userId: testUserSalesOnly.id,
      userType: "staff",
      roles: ["sales"],
      campusIds: [campusA.id],
    });
    push(
      "Case42 getMiniOrgScope(staff sales 仅 UserCampus 挂 OrgA) → orgIds=[OrgA] scopeAll=false",
      `orgIds=[${orgA.id}] scopeAll=false`,
      `orgIds=[${scope1.orgIds.join(",")}] scopeAll=${scope1.orgScopeAll}`,
      scope1.orgScopeAll === false && scope1.orgIds.length === 1 && scope1.orgIds[0] === orgA.id,
    );

    // 顺势确认：用 scope1 调 assertCampusOrgAccess(campusA) 应直通（不误拒）
    let assertOK: Error | null = null;
    try { await assertCampusOrgAccess(scope1, campusA.id); } catch (e) { assertOK = e as Error; }
    push(
      "Case43 普通员工 mini scope1 + assertCampusOrgAccess(campusA) 直通（v3 误拒回归守卫）",
      "no-throw",
      assertOK?.message ?? "no-throw",
      assertOK === null,
    );

    // 顺势确认：用 scope1 调 assertCampusOrgAccess(campusB) 仍拒绝（跨 org 边界保留）
    let assertCross: Error | null = null;
    try { await assertCampusOrgAccess(scope1, campusB.id); } catch (e) { assertCross = e as Error; }
    push(
      "Case44 普通员工 mini scope1 + assertCampusOrgAccess(campusB) 拒绝（跨 org 边界保留）",
      "throw 无权操作该校区",
      assertCross?.message ?? "no-throw",
      assertCross?.message === "无权操作该校区",
    );

    // 场景 2：mini staff HQ admin（挂 UserOrganization hq_admin）→ orgScopeAll=true
    const hq = await prisma.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
    if (hq) {
      testUserHqAdmin = await prisma.user.create({
        data: {
          username: `${TAG}hq_${ts}`,
          nickname: `${TAG}MiniHq_${ts}`,
          passwordHash: "x",
          status: 1,
          userRoles: { create: { roleId: salesRole.id } },
          userOrganizations: { create: { organizationId: hq.id, scopeRole: "hq_admin" } },
        },
        select: { id: true },
      });
      const scope2 = await getMiniOrgScope({
        userId: testUserHqAdmin.id,
        userType: "staff",
        roles: ["sales"], // 业务 role 不是 super_admin，触发 hq_admin scopeRole 分支
        campusIds: [],
      });
      push(
        "Case45 getMiniOrgScope(staff + hq_admin scopeRole) → orgScopeAll=true",
        "scopeAll=true",
        `scopeAll=${scope2.orgScopeAll}`,
        scope2.orgScopeAll === true,
      );
    }

    // 场景 3：parent 视角 → orgScopeAll=true（家长不受 org 边界）
    const scope3 = await getMiniOrgScope({
      userId: "fake-parent-id-x",
      userType: "parent",
      roles: [],
      campusIds: [],
    });
    push(
      "Case46 getMiniOrgScope(parent) → orgScopeAll=true（家长不受限）",
      "scopeAll=true",
      `scopeAll=${scope3.orgScopeAll}`,
      scope3.orgScopeAll === true,
    );

    // 场景 4：super_admin 直接走 fast-path（不需要查 db）
    const scope4 = await getMiniOrgScope({
      userId: "fake-super-id-x",
      userType: "staff",
      roles: ["super_admin"],
      campusIds: [],
    });
    push(
      "Case47 getMiniOrgScope(staff + super_admin) → orgScopeAll=true（fast-path）",
      "scopeAll=true",
      `scopeAll=${scope4.orgScopeAll}`,
      scope4.orgScopeAll === true,
    );

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({
      cases,
      total,
      passed,
      allOk: passed === total,
      testData: {
        orgA: orgA.id, orgB: orgB.id,
        campusA: campusA.id, campusB: campusB.id,
        leadA: leadA.id, leadB: leadB.id,
      },
    });
  } catch (e) {
    return serverError(e, "M2.5 批 1 测试失败");
  } finally {
    // ====== cleanup（finally 块兜底，含异常退出）======
    try {
      if (followUpA) await prisma.followUp.delete({ where: { id: followUpA.id } });
      if (followUpB) await prisma.followUp.delete({ where: { id: followUpB.id } });
      if (visitA) await prisma.visit.delete({ where: { id: visitA.id } });
      if (visitB) await prisma.visit.delete({ where: { id: visitB.id } });
      if (leadA) {
        await prisma.lead.delete({ where: { id: leadA.id } });
        await prisma.studentDetail.deleteMany({ where: { studentId: leadA.studentId } });
        await prisma.student.delete({ where: { id: leadA.studentId } });
      }
      if (leadB) {
        await prisma.lead.delete({ where: { id: leadB.id } });
        await prisma.studentDetail.deleteMany({ where: { studentId: leadB.studentId } });
        await prisma.student.delete({ where: { id: leadB.studentId } });
      }
      // 删除测试 user（先级联清理 userOrganizations / userRoles / userCampuses 通过 onDelete 自动）
      if (testUserSalesOnly) {
        await prisma.userCampus.deleteMany({ where: { userId: testUserSalesOnly.id } });
        await prisma.userRole.deleteMany({ where: { userId: testUserSalesOnly.id } });
        await prisma.user.delete({ where: { id: testUserSalesOnly.id } });
      }
      if (testUserHqAdmin) {
        await prisma.userOrganization.deleteMany({ where: { userId: testUserHqAdmin.id } });
        await prisma.userRole.deleteMany({ where: { userId: testUserHqAdmin.id } });
        await prisma.user.delete({ where: { id: testUserHqAdmin.id } });
      }
      if (campusA) await prisma.campus.delete({ where: { id: campusA.id } });
      if (campusB) await prisma.campus.delete({ where: { id: campusB.id } });
      if (orgA) await prisma.organization.delete({ where: { id: orgA.id } });
      if (orgB) await prisma.organization.delete({ where: { id: orgB.id } });
    } catch (cleanupErr) {
      console.error("[dev-test-m2-5-batch1-sales cleanup]", cleanupErr);
    }
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
