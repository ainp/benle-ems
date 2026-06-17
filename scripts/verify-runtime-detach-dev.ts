/**
 * verify-runtime-detach-dev — 运行时「点名扣完自动退班」修复验证（dev）
 *
 *   npx tsx scripts/verify-runtime-detach-dev.ts
 *
 * 验证 schedule-attendance.ts:checkAndDetachIfPeriodLow 的修复（2026-06-16）：
 *   场景A 耗尽退班：periodHours=2/deduct=2 → 点名扣 2 → 剩余 0 < 2 → ClassStudent.status 1→2（修复前漏传 excludePeriodId 永不退）。
 *   场景B 充足保留：periodHours=10/deduct=2 → 点名扣 2 → 剩余 8 ≥ 2 → 保持 status=1（不误退）。
 * 全程新增隔离测试数据（no/name 前缀 ZZTEST8G），断言后清理，绝不碰存量。
 */
import { config } from "dotenv";
// 先加载 dev 双 env（base + secrets），再动态 import src 模块——src/lib/env.ts 在 import 时即校验
// DATABASE_URL/AUTH_SECRET 等；而静态 import 会提升到 config() 之前执行，故业务模块必须动态导入。
// .env.development(base) 的 DATABASE_URL 指容器内主机名(postgres-claude，宿主不可达)；
// .env.development.local 才是宿主可达(localhost:20432)。dotenv 默认不覆盖已设值，故 .local 必须 override:true。
config({ path: ".env.development" });
config({ path: ".env.development.local", override: true });

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
const MARK = "ZZTEST8G";
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  ✅ ${m}`); } else { fail++; console.log(`  ❌ ${m}`); } };

const CAMPUS_ID = "cmqdmj27p0002xrucm06nyroe"; // 斗门珠峰校区
const ORG_ID = "cmqdlg7ho0000mwjml5hm971t";
const COURSE_ID = "seed-course-rolling";

async function buildScenario(tag: string, periodHours: number, deduct: number, orderStatus = 10) {
  const student = await prisma.student.create({
    data: { name: `${MARK}_${tag}_stu`, campusId: CAMPUS_ID, organizationId: ORG_ID },
  });
  const cls = await prisma.class.create({
    data: {
      no: `${MARK}_${tag}_cls`, name: `${MARK}_${tag}`, campusId: CAMPUS_ID, organizationId: ORG_ID,
      courseId: COURSE_ID, season: null, seasonYear: null, deduct, status: 1, maxStudent: 10,
    },
  });
  const order = await prisma.order.create({
    data: {
      no: `${MARK}_${tag}_ord`, studentId: student.id, campusId: CAMPUS_ID, organizationId: ORG_ID, status: orderStatus,
    },
  });
  const item = await prisma.orderItem.create({
    data: { orderId: order.id, courseId: COURSE_ID, courseName: `${MARK}_${tag}_course` },
  });
  const period = await prisma.orderItemPeriod.create({
    data: { orderItemId: item.id, seqNo: 1, season: null, seasonYear: null, periodHours, consumedHours: 0, classId: cls.id },
  });
  const ch = await prisma.classHour.create({
    data: {
      studentId: student.id, campusId: CAMPUS_ID, organizationId: ORG_ID, courseId: COURSE_ID,
      orderId: order.id, orderItemId: item.id,
      period: periodHours, periodRemains: periodHours, tuition: 0, tuitionRemains: 0, unitPrice: 0,
    },
  });
  await prisma.classStudent.create({ data: { classId: cls.id, studentId: student.id, status: 1 } });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const schedule = await prisma.schedule.create({
    data: {
      no: `${MARK}_${tag}_sch`, classId: cls.id, campusId: CAMPUS_ID, organizationId: ORG_ID,
      scheduleDate: today, startTime: "10:00", endTime: "11:00", deduct, status: 0,
    },
  });
  return { studentId: student.id, classId: cls.id, orderId: order.id, itemId: item.id, periodId: period.id, chId: ch.id, scheduleId: schedule.id };
}

/** 给已有 student+class 追加「一张订单 + 一期(classId=cls) + 一条课时账户」，不建 ClassStudent/Schedule。用于多期同班场景。 */
async function addOrderPeriod(studentId: string, classId: string, periodHours: number, orderStatus: number, tag: string, consumed = 0) {
  const order = await prisma.order.create({
    data: { no: `${MARK}_${tag}_ord`, studentId, campusId: CAMPUS_ID, organizationId: ORG_ID, status: orderStatus },
  });
  const item = await prisma.orderItem.create({
    data: { orderId: order.id, courseId: COURSE_ID, courseName: `${MARK}_${tag}_course` },
  });
  const period = await prisma.orderItemPeriod.create({
    data: { orderItemId: item.id, seqNo: 1, season: null, seasonYear: null, periodHours, consumedHours: consumed, classId },
  });
  await prisma.classHour.create({
    data: {
      studentId, campusId: CAMPUS_ID, organizationId: ORG_ID, courseId: COURSE_ID,
      orderId: order.id, orderItemId: item.id,
      period: periodHours, periodRemains: periodHours - consumed, tuition: 0, tuitionRemains: 0, unitPrice: 0,
      createdAt: new Date(Date.now() + 60_000), // 晚于场景主订单 → FIFO 扣减不先动它
    },
  });
  return { periodId: period.id };
}

async function cleanup() {
  // 倒序删（外键安全）：考勤/排课/课时账户ledger/课时/班级学生/订单期/订单项/订单/班级/学生
  const classes = await prisma.class.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const classIds = classes.map((c) => c.id);
  const schedules = await prisma.schedule.findMany({ where: { classId: { in: classIds } }, select: { id: true } });
  const schIds = schedules.map((s) => s.id);
  await prisma.attendance.deleteMany({ where: { scheduleId: { in: schIds } } });
  await prisma.schedule.deleteMany({ where: { id: { in: schIds } } });
  const students = await prisma.student.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const stuIds = students.map((s) => s.id);
  const chs = await prisma.classHour.findMany({ where: { studentId: { in: stuIds } }, select: { id: true } });
  await prisma.classHourLedger.deleteMany({ where: { classHourId: { in: chs.map((c) => c.id) } } });
  await prisma.classHour.deleteMany({ where: { studentId: { in: stuIds } } });
  await prisma.classStudent.deleteMany({ where: { classId: { in: classIds } } });
  const orders = await prisma.order.findMany({ where: { studentId: { in: stuIds } }, select: { id: true } });
  const orderIds = orders.map((o) => o.id);
  const items = await prisma.orderItem.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } });
  await prisma.orderItemPeriod.deleteMany({ where: { orderItemId: { in: items.map((i) => i.id) } } });
  await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await prisma.class.deleteMany({ where: { id: { in: classIds } } });
  await prisma.student.deleteMany({ where: { id: { in: stuIds } } });
}

(async () => {
  // 动态 import：env 已在文件顶部 config() 加载，src 业务模块此刻可安全求值
  const { batchAttendance } = await import("../src/services/schedule-attendance");
  const { runWithRlsBypass } = await import("../src/lib/prisma-rls-context");
  const { enrollStudents } = await import("../src/services/class.service");
  const { detachStudentFromClassIfNoActivePeriod } = await import("../src/lib/class-student-helpers");
  try {
    await cleanup(); // 清理上次残留

    // ===== 场景A：耗尽 → 应退班 =====
    console.log("== 场景A：periodHours=2 / deduct=2 → 点名扣 2 → 剩余 0 < 2 → 应退班 ==");
    const A = await buildScenario("A", 2, 2);
    await runWithRlsBypass(() =>
      batchAttendance({ scheduleId: A.scheduleId, records: [{ studentId: A.studentId, status: 1, deduct: 2 }] },
        { orgIds: [], orgScopeAll: true }));
    const aCh = await prisma.classHour.findUnique({ where: { id: A.chId }, select: { periodRemains: true } });
    const aPeriod = await prisma.orderItemPeriod.findUnique({ where: { id: A.periodId }, select: { consumedHours: true } });
    const aCs = await prisma.classStudent.findUnique({ where: { classId_studentId: { classId: A.classId, studentId: A.studentId } }, select: { status: true } });
    ok(aCh?.periodRemains === 0, `ClassHour 剩余课时 = ${aCh?.periodRemains}（期望 0，已扣减）`);
    ok(aPeriod?.consumedHours === 2, `OrderItemPeriod.consumedHours = ${aPeriod?.consumedHours}（期望 2，点名同步）`);
    ok(aCs?.status === 2, `ClassStudent.status = ${aCs?.status}（期望 2 已退课 ← 修复生效）`);

    // ===== 场景B：充足 → 应保留 =====
    console.log("\n== 场景B：periodHours=10 / deduct=2 → 点名扣 2 → 剩余 8 ≥ 2 → 应保留 ==");
    const B = await buildScenario("B", 10, 2);
    await runWithRlsBypass(() =>
      batchAttendance({ scheduleId: B.scheduleId, records: [{ studentId: B.studentId, status: 1, deduct: 2 }] },
        { orgIds: [], orgScopeAll: true }));
    const bPeriod = await prisma.orderItemPeriod.findUnique({ where: { id: B.periodId }, select: { consumedHours: true } });
    const bCs = await prisma.classStudent.findUnique({ where: { classId_studentId: { classId: B.classId, studentId: B.studentId } }, select: { status: true } });
    ok(bPeriod?.consumedHours === 2, `OrderItemPeriod.consumedHours = ${bPeriod?.consumedHours}（期望 2）`);
    ok(bCs?.status === 1, `ClassStudent.status = ${bCs?.status}（期望 1 仍在读 ← 不误退）`);

    // ===== 场景C：已对账订单(status=20) 耗尽 → 应退班（证明 [5,10,20] 口径覆盖 20，旧 [5,10] 会漏退）=====
    console.log("\n== 场景C：订单 status=20(已对账) / periodHours=2 / deduct=2 → 耗尽 → 应退班 ==");
    const C = await buildScenario("C", 2, 2, 20);
    await runWithRlsBypass(() =>
      batchAttendance({ scheduleId: C.scheduleId, records: [{ studentId: C.studentId, status: 1, deduct: 2 }] },
        { orgIds: [], orgScopeAll: true }));
    const cCs = await prisma.classStudent.findUnique({ where: { classId_studentId: { classId: C.classId, studentId: C.studentId } }, select: { status: true } });
    ok(cCs?.status === 2, `ClassStudent.status = ${cCs?.status}（期望 2 已退课 ← status=20 也纳入判定）`);

    // ===== 场景D：status=10 期耗尽 + 另有 status=20 期(有课时) → 不应误退（旧 [5,10] 看不到 20 期会错退）=====
    console.log("\n== 场景D：status=10 期耗尽 + 同班 status=20 期剩余 10 → 应保留（[5,10,20] 取并集，旧 [5,10] 会错退）==");
    const D = await buildScenario("D", 2, 2, 10);            // 主期 status=10，将被耗尽
    const D2 = await addOrderPeriod(D.studentId, D.classId, 10, 20, "D2"); // 追加 status=20 期，剩余 10
    await runWithRlsBypass(() =>
      batchAttendance({ scheduleId: D.scheduleId, records: [{ studentId: D.studentId, status: 1, deduct: 2 }] },
        { orgIds: [], orgScopeAll: true }));
    const dP1 = await prisma.orderItemPeriod.findUnique({ where: { id: D.periodId }, select: { consumedHours: true, periodHours: true } });
    const dP2 = await prisma.orderItemPeriod.findUnique({ where: { id: D2.periodId }, select: { consumedHours: true, periodHours: true } });
    const dCs = await prisma.classStudent.findUnique({ where: { classId_studentId: { classId: D.classId, studentId: D.studentId } }, select: { status: true } });
    ok((dP1!.periodHours - dP1!.consumedHours) === 0, `status=10 期剩余 = ${dP1!.periodHours - dP1!.consumedHours}（期望 0，已耗尽）`);
    ok((dP2!.periodHours - dP2!.consumedHours) === 10, `status=20 期剩余 = ${dP2!.periodHours - dP2!.consumedHours}（期望 10，未动）`);
    ok(dCs?.status === 1, `ClassStudent.status = ${dCs?.status}（期望 1 仍在读 ← 已对账期仍有课时，不误退）`);

    // ===== 场景E：enrollStudents 接受 status=20(已对账) 候选期 → 应入班（旧 [5,10] 会报「无可用期」拒入）=====
    console.log("\n== 场景E：status=20(已对账) 未排班期 periodHours=4/deduct=2 → enrollStudents 应入班 ==");
    const eStu = await prisma.student.create({ data: { name: `${MARK}_E_stu`, campusId: CAMPUS_ID, organizationId: ORG_ID } });
    const eCls = await prisma.class.create({ data: { no: `${MARK}_E_cls`, name: `${MARK}_E`, campusId: CAMPUS_ID, organizationId: ORG_ID, courseId: COURSE_ID, season: null, seasonYear: null, deduct: 2, status: 1, maxStudent: 10 } });
    const eOrder = await prisma.order.create({ data: { no: `${MARK}_E_ord`, studentId: eStu.id, campusId: CAMPUS_ID, organizationId: ORG_ID, status: 20 } });
    const eItem = await prisma.orderItem.create({ data: { orderId: eOrder.id, courseId: COURSE_ID, courseName: `${MARK}_E_course` } });
    const ePeriod = await prisma.orderItemPeriod.create({ data: { orderItemId: eItem.id, seqNo: 1, season: null, seasonYear: null, periodHours: 4, consumedHours: 0, classId: null } });
    const eRes = await runWithRlsBypass(() => enrollStudents(eCls.id, [eStu.id], { orgIds: [], orgScopeAll: true }));
    const eCs = await prisma.classStudent.findUnique({ where: { classId_studentId: { classId: eCls.id, studentId: eStu.id } }, select: { status: true } });
    const eAfter = await prisma.orderItemPeriod.findUnique({ where: { id: ePeriod.id }, select: { classId: true } });
    ok(eRes.enrolled === 1 && eCs?.status === 1, `enrolled=${eRes.enrolled} / ClassStudent.status=${eCs?.status}（期望 入班 ← status=20 期现可入班）`);
    ok(eAfter?.classId === eCls.id, `候选期 classId 联动到班级 = ${eAfter?.classId === eCls.id}（期望 true）`);

    // ===== 场景F：退费排除当期后，另有 status=20 在班期 → detach helper 应保留（旧 [5,10] 看不到 20 期会错退）=====
    console.log("\n== 场景F：退 status=10 期(排除自身) + 同班另有 status=20 期 → detach helper 应保留 ==");
    const F = await buildScenario("F", 4, 2, 10);                       // P_refund status=10，classId=班，ClassStudent 在读
    await addOrderPeriod(F.studentId, F.classId, 4, 20, "F2");          // 另一 status=20 期，classId=班
    const fRes = await detachStudentFromClassIfNoActivePeriod(prisma, F.classId, F.studentId, F.periodId);
    const fCs = await prisma.classStudent.findUnique({ where: { classId_studentId: { classId: F.classId, studentId: F.studentId } }, select: { status: true } });
    ok(fRes.detached === false && fCs?.status === 1, `detached=${fRes.detached} / status=${fCs?.status}（期望 不退/在读 ← status=20 期计入"其他在班期"）`);

    // ===== 场景G：退某期 + 同班另有期【已耗尽】(剩余0<扣课时) → detach helper 应退班（旧实现把耗尽期当 active 会留欠费成员）=====
    console.log("\n== 场景G：退 status=10 期(排除自身) + 同班另有期已耗尽(剩余0) → detach helper 应退班 ==");
    const G = await buildScenario("G", 2, 2, 10);                      // P_refund，classId=班，ClassStudent 在读
    await addOrderPeriod(G.studentId, G.classId, 2, 20, "G2", 2);      // 另一期 periodHours=2/consumed=2 → 剩余 0（已耗尽）
    const gRes = await detachStudentFromClassIfNoActivePeriod(prisma, G.classId, G.studentId, G.periodId);
    const gCs = await prisma.classStudent.findUnique({ where: { classId_studentId: { classId: G.classId, studentId: G.studentId } }, select: { status: true } });
    ok(gRes.detached === true && gCs?.status === 2, `detached=${gRes.detached} / status=${gCs?.status}（期望 退课 ← 另期已耗尽不够下次点名，不能留欠费成员）`);

    console.log(`\n${fail === 0 ? "✅" : "❌"} 运行时验证：${pass} 通过 / ${fail} 失败`);
  } finally {
    await cleanup();
    console.log("🧹 测试数据已清理");
    await prisma.$disconnect();
  }
  process.exit(fail === 0 ? 0 : 1);
})();
