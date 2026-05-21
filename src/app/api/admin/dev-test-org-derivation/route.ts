import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

/**
 * POST /api/admin/dev-test-org-derivation
 *
 * M1.1 Prisma Client Extension 端到端 smoke 测试：
 *   12 张目标表 create 自动派生 + 4 个 edge case，全部 create 后立即 LIFO cleanup
 *
 * 仅 dev 环境 + super_admin 可调；prod 直接 403
 */
interface CaseResult {
  name: string;
  expectedOrgId: string | null;
  actualOrgId?: string | null;
  ok: boolean;
  error?: string;
}

async function handlePost(_req: NextRequest, ctx: AuthContext) {
  // dev 容器 NODE_ENV=production（lessons #141），改用 DB user 推断环境：
  // dev = ems / prod = ems_prod
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (dbUrl.includes("ems_prod")) {
    return forbidden("dev-only 测试端点（检测到 prod DATABASE_URL）");
  }
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅 super_admin 可调用");
  }

  const cases: CaseResult[] = [];
  const cleanup: Array<() => Promise<unknown>> = [];

  try {
    const campus = await prisma.campus.findFirst({ where: { organizationId: { not: null } } });
    if (!campus?.organizationId) return error("NO_CAMPUS", "无可用 campus（先跑 M0 backfill）");
    const hq = await prisma.organization.findUnique({ where: { code: "HQ" } });
    if (!hq) return error("NO_HQ", "无 HQ Organization（先跑 M0 backfill）");
    const admin = await prisma.user.findFirst({ where: { username: "admin" }, select: { id: true } });
    if (!admin) return error("NO_ADMIN_USER", "无 admin user");

    const ts = Date.now();
    const campusOrg = campus.organizationId;

    // 临时 student（供 Lead/Visit/Order/ClassHour/Attendance 关联）
    // 显式 organizationId 跳过 extension，让测试更纯净
    const student = await prisma.student.create({
      data: { name: `__t_s_${ts}`, campusId: campus.id, organizationId: campusOrg },
    });
    cleanup.push(() => prisma.student.delete({ where: { id: student.id } }));

    // ===== 底座 Campus（P2 修复）=====
    const testCampus = await prisma.campus.create({
      data: { name: `__t_camp_${ts}`, shortName: `__t${ts % 100000}`, status: 1 },
    });
    cleanup.push(() => prisma.campus.delete({ where: { id: testCampus.id } }));
    cases.push({ name: "Campus/no-org→HQ", expectedOrgId: hq.id, actualOrgId: testCampus.organizationId, ok: testCampus.organizationId === hq.id });

    // ===== A 类 7 表 =====
    const lead = await prisma.lead.create({ data: { studentId: student.id, campusId: campus.id } });
    cleanup.push(() => prisma.lead.delete({ where: { id: lead.id } }));
    cases.push({ name: "Lead/campus", expectedOrgId: campusOrg, actualOrgId: lead.organizationId, ok: lead.organizationId === campusOrg });

    // Visit 需要新 student（Lead.studentId @unique 不影响 Visit；这里用同一 student 但 Visit 没 @unique）
    const visit = await prisma.visit.create({ data: { studentId: student.id, campusId: campus.id, visitedTime: new Date() } });
    cleanup.push(() => prisma.visit.delete({ where: { id: visit.id } }));
    cases.push({ name: "Visit/campus", expectedOrgId: campusOrg, actualOrgId: visit.organizationId, ok: visit.organizationId === campusOrg });

    // Student 独立（含 explicit-null edge 用）
    const student2 = await prisma.student.create({ data: { name: `__t_s2_${ts}`, campusId: campus.id } });
    cleanup.push(() => prisma.student.delete({ where: { id: student2.id } }));
    cases.push({ name: "Student/campus", expectedOrgId: campusOrg, actualOrgId: student2.organizationId, ok: student2.organizationId === campusOrg });

    const order = await prisma.order.create({ data: { no: `__T_O_${ts}`, studentId: student.id, campusId: campus.id } });
    cleanup.push(() => prisma.order.delete({ where: { id: order.id } }));
    cases.push({ name: "Order/campus", expectedOrgId: campusOrg, actualOrgId: order.organizationId, ok: order.organizationId === campusOrg });

    const cls = await prisma.class.create({ data: { no: `__T_C_${ts}`, name: `__t_${ts}`, campusId: campus.id } });
    cleanup.push(() => prisma.class.delete({ where: { id: cls.id } }));
    cases.push({ name: "Class/campus", expectedOrgId: campusOrg, actualOrgId: cls.organizationId, ok: cls.organizationId === campusOrg });

    const schedule = await prisma.schedule.create({
      data: { no: `__T_S_${ts}`, classId: cls.id, campusId: campus.id, scheduleDate: new Date(), startTime: "09:00", endTime: "10:00" },
    });
    cleanup.push(() => prisma.schedule.delete({ where: { id: schedule.id } }));
    cases.push({ name: "Schedule/campus", expectedOrgId: campusOrg, actualOrgId: schedule.organizationId, ok: schedule.organizationId === campusOrg });

    const ch = await prisma.classHour.create({ data: { studentId: student.id, campusId: campus.id } });
    cleanup.push(() => prisma.classHour.delete({ where: { id: ch.id } }));
    cases.push({ name: "ClassHour/campus", expectedOrgId: campusOrg, actualOrgId: ch.organizationId, ok: ch.organizationId === campusOrg });

    // ===== B 类 5 表 =====
    const payment1 = await prisma.payment.create({ data: { no: `__T_P1_${ts}`, orderId: order.id, price: 100 } });
    cleanup.push(() => prisma.payment.delete({ where: { id: payment1.id } }));
    cases.push({ name: "Payment/order", expectedOrgId: order.organizationId, actualOrgId: payment1.organizationId, ok: payment1.organizationId === order.organizationId });

    const deposit = await prisma.deposit.create({ data: { studentId: student.id, campusId: campus.id, amount: 100 } });
    cleanup.push(() => prisma.deposit.delete({ where: { id: deposit.id } }));
    const payment2 = await prisma.payment.create({ data: { no: `__T_P2_${ts}`, depositId: deposit.id, price: 100, bizType: "deposit" } });
    cleanup.push(() => prisma.payment.delete({ where: { id: payment2.id } }));
    cases.push({ name: "Payment/deposit", expectedOrgId: campusOrg, actualOrgId: payment2.organizationId, ok: payment2.organizationId === campusOrg });

    const payment3 = await prisma.payment.create({ data: { no: `__T_P3_${ts}`, price: 100 } });
    cleanup.push(() => prisma.payment.delete({ where: { id: payment3.id } }));
    cases.push({ name: "Payment/orphan→HQ", expectedOrgId: hq.id, actualOrgId: payment3.organizationId, ok: payment3.organizationId === hq.id });

    const refund1 = await prisma.refund.create({ data: { no: `__T_R1_${ts}`, campusId: campus.id, refundPrice: 100 } });
    cleanup.push(() => prisma.refund.delete({ where: { id: refund1.id } }));
    cases.push({ name: "Refund/campus", expectedOrgId: campusOrg, actualOrgId: refund1.organizationId, ok: refund1.organizationId === campusOrg });

    const refund2 = await prisma.refund.create({ data: { no: `__T_R2_${ts}`, paymentId: payment1.id, refundPrice: 100 } });
    cleanup.push(() => prisma.refund.delete({ where: { id: refund2.id } }));
    cases.push({ name: "Refund/payment", expectedOrgId: payment1.organizationId, actualOrgId: refund2.organizationId, ok: refund2.organizationId === payment1.organizationId });

    const refund3 = await prisma.refund.create({ data: { no: `__T_R3_${ts}`, refundPrice: 100 } });
    cleanup.push(() => prisma.refund.delete({ where: { id: refund3.id } }));
    cases.push({ name: "Refund/orphan→HQ", expectedOrgId: hq.id, actualOrgId: refund3.organizationId, ok: refund3.organizationId === hq.id });

    const agreement = await prisma.agreement.create({ data: { orderId: order.id, agreementNo: `__T_A_${ts}` } });
    cleanup.push(() => prisma.agreement.delete({ where: { id: agreement.id } }));
    cases.push({ name: "Agreement/order", expectedOrgId: order.organizationId, actualOrgId: agreement.organizationId, ok: agreement.organizationId === order.organizationId });

    const attendance = await prisma.attendance.create({ data: { no: `__T_AT_${ts}`, scheduleId: schedule.id, studentId: student.id } });
    cleanup.push(() => prisma.attendance.delete({ where: { id: attendance.id } }));
    cases.push({ name: "Attendance/schedule", expectedOrgId: schedule.organizationId, actualOrgId: attendance.organizationId, ok: attendance.organizationId === schedule.organizationId });

    const homework = await prisma.homework.create({ data: { classId: cls.id, creatorId: admin.id, title: `__t_${ts}` } });
    cleanup.push(() => prisma.homework.delete({ where: { id: homework.id } }));
    cases.push({ name: "Homework/class", expectedOrgId: cls.organizationId, actualOrgId: homework.organizationId, ok: homework.organizationId === cls.organizationId });

    // ===== Edge case =====
    const explicitNullVisit = await prisma.visit.create({
      data: { studentId: student2.id, campusId: campus.id, visitedTime: new Date(), organizationId: null },
    });
    cleanup.push(() => prisma.visit.delete({ where: { id: explicitNullVisit.id } }));
    cases.push({ name: "Edge/explicit-null-preserved", expectedOrgId: null, actualOrgId: explicitNullVisit.organizationId, ok: explicitNullVisit.organizationId === null });

    // upsert：create 分支自动派生
    const upsertOrder = await prisma.order.upsert({
      where: { no: `__T_OU_${ts}` },
      create: { no: `__T_OU_${ts}`, studentId: student.id, campusId: campus.id },
      update: { remark: "noop" },
    });
    cleanup.push(() => prisma.order.delete({ where: { id: upsertOrder.id } }));
    cases.push({ name: "Edge/upsert-create", expectedOrgId: campusOrg, actualOrgId: upsertOrder.organizationId, ok: upsertOrder.organizationId === campusOrg });

    // createMany（PG 不返回 id，先 create 再 findMany 校验）
    // Lead.studentId @unique → 每条 lead 需要独立 student
    const student3 = await prisma.student.create({ data: { name: `__t_s3_${ts}`, campusId: campus.id } });
    cleanup.push(() => prisma.student.delete({ where: { id: student3.id } }));
    const student4 = await prisma.student.create({ data: { name: `__t_s4_${ts}`, campusId: campus.id } });
    cleanup.push(() => prisma.student.delete({ where: { id: student4.id } }));
    await prisma.lead.createMany({
      data: [
        { studentId: student3.id, campusId: campus.id },
        { studentId: student4.id, campusId: campus.id },
      ],
    });
    const cmLeads = await prisma.lead.findMany({
      where: { studentId: { in: [student3.id, student4.id] } },
      select: { id: true, organizationId: true },
    });
    cleanup.push(() => prisma.lead.deleteMany({ where: { id: { in: cmLeads.map((l) => l.id) } } }));
    const allCm = cmLeads.length === 2 && cmLeads.every((l) => l.organizationId === campusOrg);
    cases.push({
      name: "Edge/createMany",
      expectedOrgId: campusOrg,
      actualOrgId: cmLeads[0]?.organizationId ?? null,
      ok: allCm,
      error: allCm ? undefined : `cmLeads=${JSON.stringify(cmLeads)}`,
    });

    const passed = cases.filter((c) => c.ok).length;
    return success({ allOk: passed === cases.length, total: cases.length, passed, cases });
  } catch (e) {
    return serverError(e, "测试端点执行失败");
  } finally {
    for (const fn of cleanup.reverse()) {
      try {
        await fn();
      } catch (cleanupErr) {
        console.error("[dev-test-org-derivation cleanup]", cleanupErr);
      }
    }
  }
}

export const POST = withAuth(handlePost);
