import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

import {
  queryClassHours,
  getClassHourById,
  getStudentClassHourSummary,
  queryLedger,
  queryPendingAdjusts,
  createAdjust,
  reviewAdjust,
} from "@/services/class-hour.service";
import {
  queryCombinations,
  createCombination,
  deleteCombination,
} from "@/services/promotion.service";
import {
  scanHolidayConflicts,
  cancelScheduleForHoliday,
  setScheduleConflictDismissed,
} from "@/services/holiday-conflict.service";
import {
  createRemedial,
  listRemedials,
  updateRemedial,
  completeRemedial,
  cancelRemedial,
  listPendingAttendances,
  countPendingAttendances,
  batchCreateRemedial,
} from "@/services/remedial.service";
import * as Balance from "@/services/class-hour-balance.service";
import { generateClassHoursForOrder } from "@/services/class-hour-generator";
import { importPresetHolidays } from "@/services/holiday.service";

interface CaseResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

const TAG = "__M25B4B_AUX_";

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
  const errMsg = async (fn: () => Promise<unknown>): Promise<string> => {
    try {
      await fn();
      return "no-throw";
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };

  let orgA: { id: string } | null = null;
  let orgB: { id: string } | null = null;
  let campusA: { id: string } | null = null;
  let campusB: { id: string } | null = null;
  let studentA: { id: string } | null = null;
  let studentB: { id: string } | null = null;
  let classA: { id: string } | null = null;
  let classB: { id: string } | null = null;
  let scheduleA: { id: string } | null = null;
  let scheduleB: { id: string } | null = null;
  let classHourA: { id: string } | null = null;
  let classHourB: { id: string } | null = null;
  let ledgerB: { id: string } | null = null;
  let adjustA: { id: string } | null = null;
  let adjustB: { id: string } | null = null;
  let adjustDirty: { id: string } | null = null;
  let attendanceA: { id: string } | null = null;
  let attendanceB: { id: string } | null = null;
  let remedialA: { id: string } | null = null;
  let remedialB: { id: string } | null = null;
  let comboA: { id: string } | null = null;
  let comboB: { id: string } | null = null;
  let holidayGlobal: { id: string } | null = null;
  let orderB: { id: string } | null = null;

  const ts = Date.now();

  try {
    // ====== org + campus + student ======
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
    studentA = await prisma.student.create({
      data: { name: `${TAG}SA_${ts}`, campusId: campusA.id },
      select: { id: true },
    });
    studentB = await prisma.student.create({
      data: { name: `${TAG}SB_${ts}`, campusId: campusB.id },
      select: { id: true },
    });

    // ====== class + schedule ======
    classA = await prisma.class.create({
      data: { no: `${TAG}NA_${ts}`, name: `${TAG}ClsA_${ts}`, campusId: campusA.id, maxStudent: 20, deduct: 1, totalPeriod: 30, status: 0 },
      select: { id: true },
    });
    classB = await prisma.class.create({
      data: { no: `${TAG}NB_${ts}`, name: `${TAG}ClsB_${ts}`, campusId: campusB.id, maxStudent: 20, deduct: 1, totalPeriod: 30, status: 0 },
      select: { id: true },
    });
    // deduct=2，配合 remedial.deduct=1 使 attendance 仍处「待补满」状态（sumRemedied 1 < origDeduct 2）
    scheduleA = await prisma.schedule.create({
      data: { no: `${TAG}SA_${ts}`, classId: classA.id, campusId: campusA.id, scheduleDate: new Date("2026-06-01"), startTime: "09:00", endTime: "10:00", deduct: 2, status: 0 },
      select: { id: true },
    });
    scheduleB = await prisma.schedule.create({
      data: { no: `${TAG}SB_${ts}`, classId: classB.id, campusId: campusB.id, scheduleDate: new Date("2026-06-01"), startTime: "09:00", endTime: "10:00", deduct: 2, status: 0 },
      select: { id: true },
    });

    // ====== ClassHour（无 courseId，纯余额骨架）+ Ledger ======
    classHourA = await prisma.classHour.create({
      data: { studentId: studentA.id, campusId: campusA.id, periodType: 1, period: 10, periodRemains: 10, tuition: 1000, tuitionRemains: 1000, unitPrice: 100 },
      select: { id: true },
    });
    classHourB = await prisma.classHour.create({
      data: { studentId: studentB.id, campusId: campusB.id, periodType: 1, period: 10, periodRemains: 10, tuition: 1000, tuitionRemains: 1000, unitPrice: 100 },
      select: { id: true },
    });
    ledgerB = await prisma.classHourLedger.create({
      data: { classHourId: classHourB.id, entryType: "PURCHASE", delta: 10, balanceAfter: 10, sourceType: "test", sourceId: `${TAG}${ts}` },
      select: { id: true },
    });

    // ====== ClassHourAdjust（status=1 待审）======
    adjustA = await prisma.classHourAdjust.create({
      data: { no: `${TAG}AA_${ts}`, studentId: studentA.id, campusId: campusA.id, classHourId: classHourA.id, adjustType: "ADD", operatePeriod: 1, operateTuition: 100, status: 1 },
      select: { id: true },
    });
    adjustB = await prisma.classHourAdjust.create({
      data: { no: `${TAG}AB_${ts}`, studentId: studentB.id, campusId: campusB.id, classHourId: classHourB.id, adjustType: "ADD", operatePeriod: 1, operateTuition: 100, status: 1 },
      select: { id: true },
    });
    // 脏数据：campusId=campusA（aCtx 可见）但 classHourId=classHourB（orgB）—— 模拟跨 org adjust 绕过 campus 守卫
    adjustDirty = await prisma.classHourAdjust.create({
      data: { no: `${TAG}AD_${ts}`, studentId: studentA.id, campusId: campusA.id, classHourId: classHourB.id, adjustType: "ADD", operatePeriod: 1, operateTuition: 100, status: 1 },
      select: { id: true },
    });

    // ====== Attendance（status=4 缺课）+ Remedial（status=0 待补）======
    attendanceA = await prisma.attendance.create({
      data: { no: `${TAG}ATA_${ts}`, scheduleId: scheduleA.id, studentId: studentA.id, status: 4, deduct: 1 },
      select: { id: true },
    });
    attendanceB = await prisma.attendance.create({
      data: { no: `${TAG}ATB_${ts}`, scheduleId: scheduleB.id, studentId: studentB.id, status: 4, deduct: 1 },
      select: { id: true },
    });
    remedialA = await prisma.remedial.create({
      data: { attendanceId: attendanceA.id, studentId: studentA.id, campusId: campusA.id, remedialType: 0, status: 0, deduct: 1 },
      select: { id: true },
    });
    remedialB = await prisma.remedial.create({
      data: { attendanceId: attendanceB.id, studentId: studentB.id, campusId: campusB.id, remedialType: 0, status: 0, deduct: 1 },
      select: { id: true },
    });

    // ====== Combination ======
    comboA = await prisma.combination.create({
      data: { name: `${TAG}CmbA_${ts}`, campusId: campusA.id, status: 1 },
      select: { id: true },
    });
    comboB = await prisma.combination.create({
      data: { name: `${TAG}CmbB_${ts}`, campusId: campusB.id, status: 1 },
      select: { id: true },
    });

    // ====== Holiday（全局强制停课，命中 2026-06-01 的 scheduleA/B）======
    holidayGlobal = await prisma.holiday.create({
      data: { name: `${TAG}HG_${ts}`, startDate: new Date("2026-06-01"), endDate: new Date("2026-06-01"), level: 1, year: 2026, status: 1 },
      select: { id: true },
    });

    // ====== Order（orgB，用于 generator 纵深防御）======
    orderB = await prisma.order.create({
      data: { no: `${TAG}OB_${ts}`, studentId: studentB.id, campusId: campusB.id },
      select: { id: true },
    });

    // ====== 三种 ctx ======
    const superCtx = { orgIds: [], orgScopeAll: true };
    const aCtx = { orgIds: [orgA.id], orgScopeAll: false };
    const fakeCtx = { orgIds: ["fake-org-id-xxx"], orgScopeAll: false };

    // ========== class-hour-query ==========
    const qchSuper = await queryClassHours({ page: 1, pageSize: 200 } as never, superCtx);
    const qchSuperHasA = qchSuper.data.some((c) => c.id === classHourA!.id);
    const qchSuperHasB = qchSuper.data.some((c) => c.id === classHourB!.id);
    push("Case1 queryClassHours(superCtx) 含 A+B", "true/true", `${qchSuperHasA}/${qchSuperHasB}`, qchSuperHasA && qchSuperHasB);

    const qchA = await queryClassHours({ page: 1, pageSize: 200 } as never, aCtx);
    const qchAHasA = qchA.data.some((c) => c.id === classHourA!.id);
    const qchAHasB = qchA.data.some((c) => c.id === classHourB!.id);
    push("Case2 queryClassHours(aCtx) 含 A 不含 B", "true/false", `${qchAHasA}/${qchAHasB}`, qchAHasA && !qchAHasB);

    const qchFake = await queryClassHours({ page: 1, pageSize: 200 } as never, fakeCtx);
    const qchFakeHasAny = qchFake.data.some((c) => c.id === classHourA!.id || c.id === classHourB!.id);
    push("Case3 queryClassHours(fakeCtx) 不含 A/B", "false", String(qchFakeHasAny), !qchFakeHasAny);

    const gchB = await getClassHourById(classHourB!.id, aCtx);
    push("Case4 getClassHourById(chB, aCtx) → null", "null", String(gchB), gchB === null);

    const gchA = await getClassHourById(classHourA!.id, aCtx);
    push("Case5 getClassHourById(chA, aCtx) → 命中", "found", gchA ? "found" : "null", !!gchA);

    const sumBaCtx = await getStudentClassHourSummary(studentB!.id, aCtx);
    push("Case6 getStudentClassHourSummary(studentB, aCtx) → 空", "0", String(sumBaCtx.classHours.length), sumBaCtx.classHours.length === 0);

    const sumBSuper = await getStudentClassHourSummary(studentB!.id, superCtx);
    push("Case7 getStudentClassHourSummary(studentB, superCtx) → 有记录", ">0", String(sumBSuper.classHours.length), sumBSuper.classHours.length > 0);

    const ledgerBaCtx = await queryLedger({ classHourId: classHourB!.id, page: 1, pageSize: 50 } as never, aCtx);
    push("Case8 queryLedger(chB, aCtx) → total 0", "0", String(ledgerBaCtx.total), ledgerBaCtx.total === 0);

    const ledgerBSuper = await queryLedger({ classHourId: classHourB!.id, page: 1, pageSize: 50 } as never, superCtx);
    push("Case9 queryLedger(chB, superCtx) → total ≥1", "≥1", String(ledgerBSuper.total), ledgerBSuper.total >= 1);

    const pendA = await queryPendingAdjusts(aCtx);
    const pendAHasA = pendA.some((a) => a.id === adjustA!.id);
    const pendAHasB = pendA.some((a) => a.id === adjustB!.id);
    push("Case10 queryPendingAdjusts(aCtx) 含 A 不含 B", "true/false", `${pendAHasA}/${pendAHasB}`, pendAHasA && !pendAHasB);

    const pendSuper = await queryPendingAdjusts(superCtx);
    const pendSuperHasBoth = pendSuper.some((a) => a.id === adjustA!.id) && pendSuper.some((a) => a.id === adjustB!.id);
    push("Case11 queryPendingAdjusts(superCtx) 含 A+B", "true", String(pendSuperHasBoth), pendSuperHasBoth);

    // ========== class-hour-adjust 守卫 ==========
    const e12 = await errMsg(() => createAdjust({ classHourId: classHourB!.id, studentId: studentB!.id, campusId: campusB!.id, adjustType: "ADD", operatePeriod: 1, operateTuition: 100 } as never, aCtx));
    push("Case12 createAdjust(chB, aCtx) → 拒绝", "课时记录不存在", e12, e12 === "课时记录不存在");

    const e13 = await errMsg(() => createAdjust({ classHourId: classHourA!.id, studentId: studentA!.id, campusId: campusB!.id, adjustType: "ADD", operatePeriod: 1, operateTuition: 100 } as never, aCtx));
    push("Case13 createAdjust(chA+campusB, aCtx) → 拒绝", "无权操作该校区", e13, e13 === "无权操作该校区");

    const e14 = await errMsg(() => reviewAdjust(adjustB!.id, { status: 2 } as never, ctx.userId, aCtx));
    push("Case14 reviewAdjust(adjustB, aCtx) → 拒绝", "调整记录不存在", e14, e14 === "调整记录不存在");

    // ========== remedial 守卫 ==========
    const e15 = await errMsg(() => createRemedial({ attendanceId: attendanceB!.id, studentId: studentB!.id, remedialType: 0, remedialDate: "2026-06-10", startTime: "09:00", endTime: "10:00" } as never, aCtx));
    push("Case15 createRemedial(attendanceB, aCtx) → 拒绝", "考勤记录不存在", e15, e15 === "考勤记录不存在");

    const lrA = await listRemedials({ page: 1, pageSize: 100 } as never, aCtx);
    const lrAHasA = lrA.data.some((r) => r.id === remedialA!.id);
    const lrAHasB = lrA.data.some((r) => r.id === remedialB!.id);
    push("Case16 listRemedials(aCtx) 含 A 不含 B", "true/false", `${lrAHasA}/${lrAHasB}`, lrAHasA && !lrAHasB);

    const lrFake = await listRemedials({ page: 1, pageSize: 100 } as never, fakeCtx);
    const lrFakeHasAny = lrFake.data.some((r) => r.id === remedialA!.id || r.id === remedialB!.id);
    push("Case17 listRemedials(fakeCtx) → 空", "false", String(lrFakeHasAny), !lrFakeHasAny);

    const lpA = await listPendingAttendances({ page: 1, pageSize: 100 } as never, aCtx);
    const lpAHasA = lpA.data.some((a) => a.id === attendanceA!.id);
    const lpAHasB = lpA.data.some((a) => a.id === attendanceB!.id);
    push("Case18 listPendingAttendances(aCtx) 含 A 不含 B", "true/false", `${lpAHasA}/${lpAHasB}`, lpAHasA && !lpAHasB);

    const cntA = await countPendingAttendances(aCtx);
    const cntSuper = await countPendingAttendances(superCtx);
    push("Case19 countPendingAttendances aCtx < superCtx", "true", `${cntA}<${cntSuper}`, cntA < cntSuper);

    const e20 = await errMsg(() => batchCreateRemedial({ scheduleId: scheduleB!.id, attendanceIds: [attendanceA!.id], remark: "" } as never, aCtx));
    push("Case20 batchCreateRemedial(target scheduleB, aCtx) → 拒绝", "目标排课不存在", e20, e20 === "目标排课不存在");

    const e21 = await errMsg(() => updateRemedial(remedialB!.id, { remark: "x" } as never, aCtx));
    push("Case21 updateRemedial(remedialB, aCtx) → 拒绝", "补课记录不存在", e21, e21 === "补课记录不存在");

    const e22 = await errMsg(() => completeRemedial(remedialB!.id, aCtx));
    push("Case22 completeRemedial(remedialB, aCtx) → 拒绝", "补课记录不存在", e22, e22 === "补课记录不存在");

    const e23 = await errMsg(() => cancelRemedial(remedialB!.id, aCtx));
    push("Case23 cancelRemedial(remedialB, aCtx) → 拒绝", "补课记录不存在", e23, e23 === "补课记录不存在");

    // ========== combination 守卫 ==========
    const qcmbA = await queryCombinations({ page: 1, pageSize: 100 } as never, aCtx);
    const qcmbAHasA = qcmbA.data.some((c) => c.id === comboA!.id);
    const qcmbAHasB = qcmbA.data.some((c) => c.id === comboB!.id);
    push("Case24 queryCombinations(aCtx) 含 A 不含 B", "true/false", `${qcmbAHasA}/${qcmbAHasB}`, qcmbAHasA && !qcmbAHasB);

    const e25 = await errMsg(() => createCombination({ name: `${TAG}X_${ts}`, campusId: campusB!.id, skus: [] } as never, aCtx));
    push("Case25 createCombination(campusB, aCtx) → 拒绝", "无权操作该校区", e25, e25 === "无权操作该校区");

    const e26 = await errMsg(() => createCombination({ name: `${TAG}Y_${ts}`, campusId: null, skus: [] } as never, aCtx));
    push("Case26 createCombination(全局, aCtx) → 拒绝", "无权创建全局组合优惠", e26, e26 === "无权创建全局组合优惠");

    const e27 = await errMsg(() => deleteCombination(comboB!.id, aCtx));
    push("Case27 deleteCombination(comboB, aCtx) → 拒绝", "组合优惠不存在", e27, e27 === "组合优惠不存在");

    // ========== holiday-conflict 守卫 ==========
    const hcA = await scanHolidayConflicts(aCtx, { year: 2026 });
    const hcAHasA = hcA.some((c) => c.scheduleId === scheduleA!.id);
    const hcAHasB = hcA.some((c) => c.scheduleId === scheduleB!.id);
    push("Case28 scanHolidayConflicts(aCtx) 含 A 不含 B", "true/false", `${hcAHasA}/${hcAHasB}`, hcAHasA && !hcAHasB);

    const hcSuper = await scanHolidayConflicts(superCtx, { year: 2026 });
    const hcSuperHasBoth = hcSuper.some((c) => c.scheduleId === scheduleA!.id) && hcSuper.some((c) => c.scheduleId === scheduleB!.id);
    push("Case29 scanHolidayConflicts(superCtx) 含 A+B", "true", String(hcSuperHasBoth), hcSuperHasBoth);

    const e30 = await errMsg(() => cancelScheduleForHoliday(scheduleB!.id, aCtx));
    push("Case30 cancelScheduleForHoliday(scheduleB, aCtx) → 拒绝", "排课不存在", e30, e30 === "排课不存在");

    const e31 = await errMsg(() => setScheduleConflictDismissed(scheduleB!.id, true, aCtx));
    push("Case31 setScheduleConflictDismissed(scheduleB, aCtx) → 拒绝", "排课不存在", e31, e31 === "排课不存在");

    // ========== balance / generator 纵深防御 ==========
    const balBaCtx = await Balance.getBalance(prisma, studentB!.id, null, aCtx);
    push("Case32 Balance.getBalance(studentB, aCtx) → 0", "0", String(balBaCtx.totalRemains), balBaCtx.totalRemains === 0);

    const balBSuper = await Balance.getBalance(prisma, studentB!.id, null, superCtx);
    push("Case33 Balance.getBalance(studentB, superCtx) → >0", ">0", String(balBSuper.totalRemains), balBSuper.totalRemains > 0);

    const chkBaCtx = await Balance.check(prisma, studentB!.id, null, 1, aCtx);
    push("Case34 Balance.check(studentB, 1, aCtx) → false", "false", String(chkBaCtx), chkBaCtx === false);

    // M2.6 阶段 3：收敛裸事务到 runScopedTx（不包 bypass — 本例刻意用受限 aCtx 断言被 app-layer 守卫拒绝，
    // bypass 会破坏负向语义）。拒绝在 generateClassHoursForOrder 入口 aCtx 校验时抛出，先于任何 tx 操作。
    const e35 = await errMsg(() =>
      runScopedTx((tx) => generateClassHoursForOrder(tx, orderB!.id, "order", orderB!.id, aCtx)),
    );
    push("Case35 generateClassHoursForOrder(orderB, aCtx) → 拒绝", "无权为该订单生成课时", e35, e35 === "无权为该订单生成课时");

    // Case36 关键回归（Codex 第 11 轮 finding 1）：adjust.campus 在 aCtx 但 classHour 跨 org → 审批被 classHour org 守卫拦截
    const e36 = await errMsg(() => reviewAdjust(adjustDirty!.id, { status: 2 } as never, ctx.userId, aCtx));
    push("Case36 reviewAdjust(脏数据 campusA→chB, aCtx) → 拒绝", "课时记录不存在", e36, e36 === "课时记录不存在");
    // 二次确认：classHourB 未被扣（守卫生效，余额仍为 10）
    const chBAfter = await prisma.classHour.findUnique({ where: { id: classHourB!.id }, select: { periodRemains: true } });
    push("Case36b classHourB 余额未被跨 org 审批改动", "10", String(chBAfter?.periodRemains), chBAfter?.periodRemains === 10);

    // Case37（Codex 第 11 轮 finding 2）：importPresetHolidays 传他人 org campusB → 入口守卫拦截
    const e37 = await errMsg(() => importPresetHolidays(2099, aCtx, campusB!.id));
    push("Case37 importPresetHolidays(campusB, aCtx) → 拒绝", "无权操作该校区", e37, e37 === "无权操作该校区");

    const allOk = cases.every((c) => c.ok);
    const summary = allOk
      ? "🎉 M2.5 批 4B（教学辅助）dev 全部断言通过"
      : `❌ 有 ${cases.filter((c) => !c.ok).length} 项失败`;

    return success({ summary, total: cases.length, passed: cases.filter((c) => c.ok).length, cases });
  } catch (e) {
    return serverError(e, "dev-test 执行异常");
  } finally {
    try {
      if (orderB) await prisma.order.delete({ where: { id: orderB.id } }).catch(() => null);
      if (holidayGlobal) await prisma.holiday.delete({ where: { id: holidayGlobal.id } }).catch(() => null);
      const cmbIds = [comboA?.id, comboB?.id].filter((x): x is string => !!x);
      if (cmbIds.length > 0) {
        await prisma.combinationSku.deleteMany({ where: { combinationId: { in: cmbIds } } });
        await prisma.combination.deleteMany({ where: { id: { in: cmbIds } } });
      }
      const remIds = [remedialA?.id, remedialB?.id].filter((x): x is string => !!x);
      if (remIds.length > 0) await prisma.remedial.deleteMany({ where: { id: { in: remIds } } });
      const attIds = [attendanceA?.id, attendanceB?.id].filter((x): x is string => !!x);
      if (attIds.length > 0) await prisma.attendance.deleteMany({ where: { id: { in: attIds } } });
      // ClassHourAdjust（含 createAdjust 可能产生的额外行，按 studentId 清）
      const stuIds = [studentA?.id, studentB?.id].filter((x): x is string => !!x);
      if (stuIds.length > 0) await prisma.classHourAdjust.deleteMany({ where: { studentId: { in: stuIds } } });
      if (ledgerB) await prisma.classHourLedger.delete({ where: { id: ledgerB.id } }).catch(() => null);
      const chIds = [classHourA?.id, classHourB?.id].filter((x): x is string => !!x);
      if (chIds.length > 0) {
        await prisma.classHourLedger.deleteMany({ where: { classHourId: { in: chIds } } });
        await prisma.classHour.deleteMany({ where: { id: { in: chIds } } });
      }
      const schIds = [scheduleA?.id, scheduleB?.id].filter((x): x is string => !!x);
      if (schIds.length > 0) await prisma.schedule.deleteMany({ where: { id: { in: schIds } } });
      const clsIds = [classA?.id, classB?.id].filter((x): x is string => !!x);
      if (clsIds.length > 0) await prisma.class.deleteMany({ where: { id: { in: clsIds } } });
      const ordIds = [orderB?.id].filter((x): x is string => !!x);
      if (ordIds.length > 0) await prisma.order.deleteMany({ where: { id: { in: ordIds } } });
      if (studentA) {
        await prisma.studentDetail.deleteMany({ where: { studentId: studentA.id } });
        await prisma.student.delete({ where: { id: studentA.id } }).catch(() => null);
      }
      if (studentB) {
        await prisma.studentDetail.deleteMany({ where: { studentId: studentB.id } });
        await prisma.student.delete({ where: { id: studentB.id } }).catch(() => null);
      }
      if (campusA) await prisma.campus.delete({ where: { id: campusA.id } }).catch(() => null);
      if (campusB) await prisma.campus.delete({ where: { id: campusB.id } }).catch(() => null);
      if (orgA) await prisma.organization.delete({ where: { id: orgA.id } }).catch(() => null);
      if (orgB) await prisma.organization.delete({ where: { id: orgB.id } }).catch(() => null);
    } catch (cleanupErr) {
      console.error("[dev-test-m2-5-batch4b-teaching-aux cleanup]", cleanupErr);
    }
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
