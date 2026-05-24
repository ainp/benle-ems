import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

import {
  queryClasses,
  getClassById,
  createClass,
  updateClass,
  deleteClass,
  getClassStudents,
  enrollStudents,
  unenrollStudent,
  getAllClassesSimple,
} from "@/services/class.service";
import {
  queryClassrooms,
  createClassroom,
  updateClassroom,
  deleteClassroom,
} from "@/services/classroom.service";
import {
  querySchedules,
  getScheduleById,
  queryHomeworks as queryHomeworksFromSched,
} from "@/services/schedule.queries";
import {
  createSchedule,
  batchCreateSchedules,
  updateSchedule,
  cancelSchedule,
} from "@/services/schedule.mutations";
import {
  batchAttendance,
  modifyAttendance,
  revokeAttendance,
} from "@/services/schedule-attendance";
import {
  createHomework,
  updateHomework,
  deleteHomework,
  queryHomeworks,
  getHomeworkDetail,
  gradeSubmission,
  saveAnnotation,
  getAttachmentForAnnotate,
} from "@/services/homework.service";

interface CaseResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

const TAG = "__M25B4A_TEACH_";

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
  let studentA: { id: string } | null = null;
  let studentB: { id: string } | null = null;
  let classroomA: { id: string } | null = null;
  let classroomB: { id: string } | null = null;
  let classA: { id: string } | null = null;
  let classB: { id: string } | null = null;
  let scheduleA: { id: string } | null = null;
  let scheduleB: { id: string } | null = null;
  let attendanceB: { id: string } | null = null;
  let homeworkA: { id: string } | null = null;
  let homeworkB: { id: string } | null = null;
  let homeworkStudentB: { id: string } | null = null;
  let attachmentB: { id: string } | null = null;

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

    studentA = await prisma.student.create({
      data: { name: `${TAG}SA_${ts}`, campusId: campusA.id },
      select: { id: true },
    });
    studentB = await prisma.student.create({
      data: { name: `${TAG}SB_${ts}`, campusId: campusB.id },
      select: { id: true },
    });

    classroomA = await prisma.classroom.create({
      data: { name: `${TAG}RoomA_${ts}`, campusId: campusA.id, maxStudent: 20, sort: 0 },
      select: { id: true },
    });
    classroomB = await prisma.classroom.create({
      data: { name: `${TAG}RoomB_${ts}`, campusId: campusB.id, maxStudent: 20, sort: 0 },
      select: { id: true },
    });

    // Class — 不带 courseId，纯班级骨架
    classA = await prisma.class.create({
      data: {
        no: `${TAG}NA_${ts}`,
        name: `${TAG}ClassA_${ts}`,
        campusId: campusA.id,
        maxStudent: 20,
        deduct: 1,
        totalPeriod: 30,
        status: 0,
      },
      select: { id: true },
    });
    classB = await prisma.class.create({
      data: {
        no: `${TAG}NB_${ts}`,
        name: `${TAG}ClassB_${ts}`,
        campusId: campusB.id,
        maxStudent: 20,
        deduct: 1,
        totalPeriod: 30,
        status: 0,
      },
      select: { id: true },
    });

    // Schedule（注意没有 courseId 不影响 schedule）
    scheduleA = await prisma.schedule.create({
      data: {
        no: `${TAG}SA_${ts}`,
        classId: classA.id,
        campusId: campusA.id,
        scheduleDate: new Date("2026-06-01"),
        startTime: "09:00",
        endTime: "10:00",
        deduct: 1,
        status: 0,
      },
      select: { id: true },
    });
    scheduleB = await prisma.schedule.create({
      data: {
        no: `${TAG}SB_${ts}`,
        classId: classB.id,
        campusId: campusB.id,
        scheduleDate: new Date("2026-06-01"),
        startTime: "09:00",
        endTime: "10:00",
        deduct: 1,
        status: 0,
      },
      select: { id: true },
    });

    // Attendance B（用于跨 org modify/revoke 守卫测试）
    attendanceB = await prisma.attendance.create({
      data: {
        no: `${TAG}ATB_${ts}`,
        scheduleId: scheduleB.id,
        studentId: studentB.id,
        status: 1,
        deduct: 0,
      },
      select: { id: true },
    });

    // Homework
    homeworkA = await prisma.homework.create({
      data: {
        classId: classA.id,
        title: `${TAG}HwA`,
        content: "test",
        contentFormat: 1,
        status: 1,
        creatorId: ctx.userId,
      },
      select: { id: true },
    });
    homeworkB = await prisma.homework.create({
      data: {
        classId: classB.id,
        title: `${TAG}HwB`,
        content: "test",
        contentFormat: 1,
        status: 1,
        creatorId: ctx.userId,
      },
      select: { id: true },
    });

    // HomeworkStudent + Attachment for cross-org annotation guard
    homeworkStudentB = await prisma.homeworkStudent.create({
      data: { homeworkId: homeworkB.id, studentId: studentB.id, status: 0 },
      select: { id: true },
    });
    attachmentB = await prisma.homeworkAttachment.create({
      data: {
        hwStudentId: homeworkStudentB.id,
        type: "image",
        fileName: "test.png",
        fileKey: `${TAG}test`,
        fileUrl: "https://test.example/test.png",
        fileSize: 100,
        mimeType: "image/png",
        sort: 0,
      },
      select: { id: true },
    });

    // ====== 三种 ctx ======
    const superCtx = { orgIds: [], orgScopeAll: true };
    const aCtx = { orgIds: [orgA.id], orgScopeAll: false };
    const fakeCtx = { orgIds: ["fake-org-id-xxx"], orgScopeAll: false };

    // ====== Class 查询出口 ======
    const qcSuper = await queryClasses({ page: 1, pageSize: 100 } as never, superCtx);
    const qcSuperHasA = qcSuper.data.some((c) => c.id === classA!.id);
    const qcSuperHasB = qcSuper.data.some((c) => c.id === classB!.id);
    push("Case1 queryClasses(superCtx) 含 A+B", "true/true", `${qcSuperHasA}/${qcSuperHasB}`, qcSuperHasA && qcSuperHasB);

    const qcA = await queryClasses({ page: 1, pageSize: 100 } as never, aCtx);
    const qcAHasA = qcA.data.some((c) => c.id === classA!.id);
    const qcAHasB = qcA.data.some((c) => c.id === classB!.id);
    push("Case2 queryClasses(aCtx) 含 A 不含 B", "true/false", `${qcAHasA}/${qcAHasB}`, qcAHasA && !qcAHasB);

    const gcB = await getClassById(classB!.id, aCtx);
    push("Case3 getClassById(classB, aCtx) → null", "null", String(gcB), gcB === null);

    const sa = await getAllClassesSimple({}, aCtx);
    const saHasB = sa.some((c) => c.id === classB!.id);
    push("Case4 getAllClassesSimple(aCtx) 不含 B", "false", String(saHasB), !saHasB);

    // ====== Class 写入守卫 ======
    let createErr: Error | null = null;
    try {
      await createClass(
        { name: `${TAG}NewCls`, campusId: campusB!.id, maxStudent: 10, deduct: 1, totalPeriod: 30, teacherIds: [], season: null, seasonYear: null } as never,
        { createdBy: ctx.userId, orgScope: aCtx },
      );
    } catch (e) { createErr = e as Error; }
    push("Case5 createClass(aCtx, campusB) 写入拒绝", "throw 无权操作该校区", createErr?.message ?? "no-throw", createErr?.message === "无权操作该校区");

    let updErr: Error | null = null;
    try { await updateClass(classB!.id, { name: "hack" } as never, aCtx); } catch (e) { updErr = e as Error; }
    push("Case6 updateClass(classB, aCtx) 拒绝", "throw 班级不存在", updErr?.message ?? "no-throw", updErr?.message === "班级不存在");

    let delErr: Error | null = null;
    try { await deleteClass(classB!.id, { orgScope: aCtx }); } catch (e) { delErr = e as Error; }
    push("Case7 deleteClass(classB, aCtx) 拒绝", "throw 班级不存在", delErr?.message ?? "no-throw", delErr?.message === "班级不存在");

    const gsB = await getClassStudents(classB!.id, aCtx);
    push("Case8 getClassStudents(classB, aCtx) 空数组", "0", String(gsB.length), gsB.length === 0);

    let enrollErr: Error | null = null;
    try { await enrollStudents(classB!.id, [studentA!.id], aCtx); } catch (e) { enrollErr = e as Error; }
    push("Case9 enrollStudents(classB, aCtx) 拒绝", "throw 班级不存在", enrollErr?.message ?? "no-throw", enrollErr?.message === "班级不存在");

    let unenrollErr: Error | null = null;
    try { await unenrollStudent(classB!.id, studentB!.id, aCtx); } catch (e) { unenrollErr = e as Error; }
    push("Case10 unenrollStudent(classB, aCtx) 拒绝", "throw 班级不存在", unenrollErr?.message ?? "no-throw", unenrollErr?.message === "班级不存在");

    // ====== Classroom 查询 + 写入守卫 ======
    const qrA = await queryClassrooms(aCtx);
    const qrAHasB = qrA.some((r) => r.id === classroomB!.id);
    push("Case11 queryClassrooms(aCtx) 不含 classroomB", "false", String(qrAHasB), !qrAHasB);

    let crCreateErr: Error | null = null;
    try {
      await createClassroom({ name: "hack", campusId: campusB!.id, maxStudent: 10 } as never, aCtx);
    } catch (e) { crCreateErr = e as Error; }
    push("Case12 createClassroom(aCtx, campusB) 拒绝", "throw 无权操作该校区", crCreateErr?.message ?? "no-throw", crCreateErr?.message === "无权操作该校区");

    let crUpdErr: Error | null = null;
    try { await updateClassroom(classroomB!.id, { name: "hack" }, aCtx); } catch (e) { crUpdErr = e as Error; }
    push("Case13 updateClassroom(classroomB, aCtx) 拒绝", "throw 教室不存在", crUpdErr?.message ?? "no-throw", crUpdErr?.message === "教室不存在");

    let crDelErr: Error | null = null;
    try { await deleteClassroom(classroomB!.id, aCtx); } catch (e) { crDelErr = e as Error; }
    push("Case14 deleteClassroom(classroomB, aCtx) 拒绝", "throw 教室不存在", crDelErr?.message ?? "no-throw", crDelErr?.message === "教室不存在");

    // ====== Schedule 查询 + 守卫 ======
    const qsA = await querySchedules({ page: 1, pageSize: 100 } as never, aCtx);
    const qsAHasB = qsA.data.some((s) => s.id === scheduleB!.id);
    push("Case15 querySchedules(aCtx) 不含 scheduleB", "false", String(qsAHasB), !qsAHasB);

    const gsdB = await getScheduleById(scheduleB!.id, aCtx);
    push("Case16 getScheduleById(scheduleB, aCtx) → null", "null", String(gsdB), gsdB === null);

    let schCreateErr: Error | null = null;
    try {
      await createSchedule({
        classId: classB!.id, campusId: campusB!.id,
        scheduleDate: "2026-07-01", startTime: "09:00", endTime: "10:00", deduct: 1,
      } as never, aCtx);
    } catch (e) { schCreateErr = e as Error; }
    push("Case17 createSchedule(aCtx, campusB) 拒绝", "throw 无权操作该校区", schCreateErr?.message ?? "no-throw", schCreateErr?.message === "无权操作该校区");

    let schBatchErr: Error | null = null;
    try {
      await batchCreateSchedules({
        classId: classB!.id, campusId: campusB!.id,
        schedule: [{ weekday: 1, startTime: "09:00", endTime: "10:00" }],
      }, aCtx);
    } catch (e) { schBatchErr = e as Error; }
    push("Case18 batchCreateSchedules(aCtx, campusB) 拒绝", "throw 无权操作该校区", schBatchErr?.message ?? "no-throw", schBatchErr?.message === "无权操作该校区");

    let schUpdErr: Error | null = null;
    try { await updateSchedule(scheduleB!.id, { scheduleDate: "2026-07-15" }, aCtx); } catch (e) { schUpdErr = e as Error; }
    push("Case19 updateSchedule(scheduleB, aCtx) 拒绝", "throw 排课不存在", schUpdErr?.message ?? "no-throw", schUpdErr?.message === "排课不存在");

    let schCancelErr: Error | null = null;
    try { await cancelSchedule(scheduleB!.id, aCtx); } catch (e) { schCancelErr = e as Error; }
    push("Case20 cancelSchedule(scheduleB, aCtx) 拒绝", "throw 排课不存在", schCancelErr?.message ?? "no-throw", schCancelErr?.message === "排课不存在");

    let batchAttErr: Error | null = null;
    try {
      await batchAttendance({
        scheduleId: scheduleB!.id,
        records: [{ studentId: studentB!.id, status: 1, deduct: 0 } as never],
      } as never, aCtx);
    } catch (e) { batchAttErr = e as Error; }
    push("Case21 batchAttendance(scheduleB, aCtx) 拒绝", "throw 排课不存在", batchAttErr?.message ?? "no-throw", batchAttErr?.message === "排课不存在");

    let modAttErr: Error | null = null;
    try { await modifyAttendance(attendanceB!.id, 3, aCtx, ctx.userId); } catch (e) { modAttErr = e as Error; }
    push("Case22 modifyAttendance(attendanceB, aCtx) 拒绝", "throw 考勤记录不存在", modAttErr?.message ?? "no-throw", modAttErr?.message === "考勤记录不存在");

    let revAttErr: Error | null = null;
    try { await revokeAttendance(scheduleB!.id, aCtx, ctx.userId); } catch (e) { revAttErr = e as Error; }
    push("Case23 revokeAttendance(scheduleB, aCtx) 拒绝", "throw 排课不存在", revAttErr?.message ?? "no-throw", revAttErr?.message === "排课不存在");

    // ====== Homework 守卫 ======
    let hwCreateErr: Error | null = null;
    try {
      await createHomework({ classId: classB!.id, title: "hack", content: "h", contentFormat: 1, creatorId: ctx.userId } as never, aCtx);
    } catch (e) { hwCreateErr = e as Error; }
    push("Case24 createHomework(aCtx, classB) 拒绝", "throw 班级不存在", hwCreateErr?.message ?? "no-throw", hwCreateErr?.message === "班级不存在");

    const qhA = await queryHomeworks(classB!.id, aCtx, 1, 100);
    push("Case25 queryHomeworks(classB, aCtx) → 空", "0", String(qhA.total), qhA.total === 0);

    const ghB = await getHomeworkDetail(homeworkB!.id, aCtx);
    push("Case26 getHomeworkDetail(homeworkB, aCtx) → null", "null", String(ghB), ghB === null);

    let hwUpdErr: Error | null = null;
    try { await updateHomework(homeworkB!.id, { title: "hack" }, aCtx); } catch (e) { hwUpdErr = e as Error; }
    push("Case27 updateHomework(homeworkB, aCtx) 拒绝", "throw 作业不存在", hwUpdErr?.message ?? "no-throw", hwUpdErr?.message === "作业不存在");

    let hwDelErr: Error | null = null;
    try { await deleteHomework(homeworkB!.id, aCtx); } catch (e) { hwDelErr = e as Error; }
    push("Case28 deleteHomework(homeworkB, aCtx) 拒绝", "throw 作业不存在", hwDelErr?.message ?? "no-throw", hwDelErr?.message === "作业不存在");

    let gradeErr: Error | null = null;
    try { await gradeSubmission(homeworkB!.id, studentB!.id, { score: 95 } as never, ctx.userId, aCtx); } catch (e) { gradeErr = e as Error; }
    push("Case29 gradeSubmission(homeworkB, aCtx) 拒绝", "throw 作业不存在", gradeErr?.message ?? "no-throw", gradeErr?.message === "作业不存在");

    let annotErr: Error | null = null;
    try {
      await saveAnnotation(attachmentB!.id, { annotations: [], annotatedFileKey: null, annotatedFileUrl: null } as never, aCtx);
    } catch (e) { annotErr = e as Error; }
    push("Case30 saveAnnotation(attachmentB, aCtx) 拒绝", "throw 附件不存在", annotErr?.message ?? "no-throw", annotErr?.message === "附件不存在");

    const attA = await getAttachmentForAnnotate(attachmentB!.id, aCtx);
    push("Case31 getAttachmentForAnnotate(attachmentB, aCtx) → null", "null", String(attA), attA === null);

    // ====== fakeCtx → 全部查询为空 ======
    const qcFake = await queryClasses({ page: 1, pageSize: 100 } as never, fakeCtx);
    push("Case32 queryClasses(fakeCtx) → 0", "0", String(qcFake.total), qcFake.total === 0);

    const qsFake = await querySchedules({ page: 1, pageSize: 100 } as never, fakeCtx);
    push("Case33 querySchedules(fakeCtx) → 0", "0", String(qsFake.total), qsFake.total === 0);

    // ====== Reuse: queryHomeworks from schedule.queries ======
    const qhsB = await queryHomeworksFromSched(classB!.id, aCtx);
    push("Case34 schedule.queries.queryHomeworks(classB, aCtx) → 空", "0", String(qhsB.total), qhsB.total === 0);

    // ====== 跨组织写入守卫（v2 — Codex stop-time review）======
    // Case35 createSchedule 用合法 campusA 通过 assertCampusOrgAccess，但 classId 是跨 org 的 classB
    let schCrossClassErr: Error | null = null;
    try {
      await createSchedule({
        classId: classB!.id, campusId: campusA!.id,
        scheduleDate: "2026-08-01", startTime: "09:00", endTime: "10:00", deduct: 1,
      } as never, aCtx);
    } catch (e) { schCrossClassErr = e as Error; }
    push("Case35 createSchedule(aCtx, classB跨org班级) 拒绝", "throw 班级不存在", schCrossClassErr?.message ?? "no-throw", schCrossClassErr?.message === "班级不存在");

    // Case36 createSchedule 自有 classA 但 campusId 是跨 org 的 campusB
    let schMismatchErr: Error | null = null;
    try {
      await createSchedule({
        classId: classA!.id, campusId: campusB!.id,
        scheduleDate: "2026-08-01", startTime: "09:00", endTime: "10:00", deduct: 1,
      } as never, aCtx);
    } catch (e) { schMismatchErr = e as Error; }
    push("Case36 createSchedule(aCtx, classA+campusB跨org校区) 拒绝", "throw 无权操作该校区", schMismatchErr?.message ?? "no-throw", schMismatchErr?.message === "无权操作该校区");

    // Case37 createSchedule 自有 classA+campusA 但 classroomId 是跨 org 的 classroomB
    let schRoomErr: Error | null = null;
    try {
      await createSchedule({
        classId: classA!.id, campusId: campusA!.id, classroomId: classroomB!.id,
        scheduleDate: "2026-08-01", startTime: "09:00", endTime: "10:00", deduct: 1,
      } as never, aCtx);
    } catch (e) { schRoomErr = e as Error; }
    push("Case37 createSchedule(aCtx, classroomB跨org教室) 拒绝", "throw 教室不存在或不属于该校区", schRoomErr?.message ?? "no-throw", schRoomErr?.message === "教室不存在或不属于该校区");

    // Case38 createClass 自有 campusA 但 classroomId 跨 org
    let clsRoomErr: Error | null = null;
    try {
      await createClass(
        { name: `${TAG}RoomHack`, campusId: campusA!.id, classroomId: classroomB!.id, maxStudent: 10, deduct: 1, totalPeriod: 30, teacherIds: [], season: null, seasonYear: null } as never,
        { createdBy: ctx.userId, orgScope: aCtx },
      );
    } catch (e) { clsRoomErr = e as Error; }
    push("Case38 createClass(aCtx, campusA+classroomB跨org教室) 拒绝", "throw 教室不存在或不属于该校区", clsRoomErr?.message ?? "no-throw", clsRoomErr?.message === "教室不存在或不属于该校区");

    // Case39 updateClass 自有 classA 但改派 classroomId 跨 org
    let updRoomErr: Error | null = null;
    try { await updateClass(classA!.id, { classroomId: classroomB!.id } as never, aCtx); } catch (e) { updRoomErr = e as Error; }
    push("Case39 updateClass(classA, classroomB跨org教室) 拒绝", "throw 教室不存在或不属于该校区", updRoomErr?.message ?? "no-throw", updRoomErr?.message === "教室不存在或不属于该校区");

    // Case40 batchAttendance 自有 scheduleA 但点名对象是跨 org 学生 studentB（org 边界守卫 step① 拦截）
    let attCrossErr: Error | null = null;
    try {
      await batchAttendance({
        scheduleId: scheduleA!.id,
        records: [{ studentId: studentB!.id, status: 1, deduct: 0 } as never],
      } as never, aCtx);
    } catch (e) { attCrossErr = e as Error; }
    push("Case40 batchAttendance(scheduleA, 跨org学生studentB) 拒绝", "throw 存在跨组织的考勤对象", attCrossErr?.message ?? "no-throw", attCrossErr?.message === "存在跨组织的考勤对象");

    // Case42 batchAttendance 同 org 内但非本班成员的 studentA（org 边界放行，业务检查 step② 拦截）
    let attNonMemberErr: Error | null = null;
    try {
      await batchAttendance({
        scheduleId: scheduleA!.id,
        records: [{ studentId: studentA!.id, status: 1, deduct: 0 } as never],
      } as never, aCtx);
    } catch (e) { attNonMemberErr = e as Error; }
    push("Case42 batchAttendance(scheduleA, 同org非本班studentA) 拒绝", "throw 存在不属于该班级的考勤对象", attNonMemberErr?.message ?? "no-throw", attNonMemberErr?.message === "存在不属于该班级的考勤对象");

    // Case43 关键回归：跨 org 学生 studentB 持有指向 scheduleA 的待补课记录，
    // 「补课例外」business 检查会放行，但 org 完整性守卫 step① 必须先拦截（防补课例外放行跨组织扣课时）
    const remedialCross = await prisma.remedial.create({
      data: { studentId: studentB!.id, scheduleId: scheduleA!.id, status: 0, remedialType: 1, deduct: 1 },
      select: { id: true },
    });
    let attRemedialCrossErr: Error | null = null;
    try {
      await batchAttendance({
        scheduleId: scheduleA!.id,
        records: [{ studentId: studentB!.id, status: 1, deduct: 0 } as never],
      } as never, aCtx);
    } catch (e) { attRemedialCrossErr = e as Error; }
    push("Case43 batchAttendance(scheduleA, 跨org学生studentB+持remedial) 仍拒绝", "throw 存在跨组织的考勤对象", attRemedialCrossErr?.message ?? "no-throw", attRemedialCrossErr?.message === "存在跨组织的考勤对象");

    // Case44 关键回归（多 org scope）：调用者同时拥有 orgA+orgB scope，studentB(orgB)+持remedial 通过旧「学生 org ∈ 集合」检查，
    // 但排课在 orgA → student.org !== schedule.org 必须拦截（防多 org scope 下跨组织扣课时）
    const multiCtx = { orgIds: [orgA!.id, orgB!.id], orgScopeAll: false };
    let attMultiOrgErr: Error | null = null;
    try {
      await batchAttendance({
        scheduleId: scheduleA!.id,
        records: [{ studentId: studentB!.id, status: 1, deduct: 0 } as never],
      } as never, multiCtx);
    } catch (e) { attMultiOrgErr = e as Error; }
    push("Case44 batchAttendance(multiCtx[A,B], scheduleA(A)+studentB(B)+持remedial) 拒绝", "throw 存在跨组织的考勤对象", attMultiOrgErr?.message ?? "no-throw", attMultiOrgErr?.message === "存在跨组织的考勤对象");
    await prisma.remedial.delete({ where: { id: remedialCross.id } }).catch(() => null);

    // Case45 关键回归（Codex Round10）：nullable organizationId 的 `!==` 比较会把 null===null 当成「同 org」放行。
    // 构造 studentA 为 classA 在读成员（业务检查 step② 会放行），再把 scheduleA.org 与 studentA.org 双双置 null，
    // 旧实现 expectedOrgId(null) === sOrg(null) 为真 → 跨 org 守卫漏过 → 成员检查放行 → 真扣课时（BUG）。
    // 新实现 fail-closed：expectedOrgId==null 直接拦截。用 superCtx(orgScopeAll) 才能查到 null-org 排课。
    const csNull = await prisma.classStudent.create({
      data: { classId: classA!.id, studentId: studentA!.id, status: 1 },
      select: { id: true },
    });
    await prisma.$executeRawUnsafe(`UPDATE schedules SET "organizationId" = NULL WHERE id = $1`, scheduleA!.id);
    await prisma.$executeRawUnsafe(`UPDATE students SET "organizationId" = NULL WHERE id = $1`, studentA!.id);
    let attNullOrgErr: Error | null = null;
    try {
      await batchAttendance({
        scheduleId: scheduleA!.id,
        records: [{ studentId: studentA!.id, status: 1, deduct: 0 } as never],
      } as never, superCtx);
    } catch (e) { attNullOrgErr = e as Error; }
    push("Case45 batchAttendance(superCtx, scheduleA.org=null+studentA.org=null+成员) fail-closed 拒绝", "throw 存在跨组织的考勤对象", attNullOrgErr?.message ?? "no-throw", attNullOrgErr?.message === "存在跨组织的考勤对象");
    // 恢复 org 冗余列 + 清理临时成员关系
    await prisma.$executeRawUnsafe(`UPDATE schedules SET "organizationId" = $1 WHERE id = $2`, orgA!.id, scheduleA!.id);
    await prisma.$executeRawUnsafe(`UPDATE students SET "organizationId" = $1 WHERE id = $2`, orgA!.id, studentA!.id);
    await prisma.classStudent.delete({ where: { id: csNull.id } }).catch(() => null);

    // Case41 createHomework 自有 classA 指定 studentIds=[跨org studentB] → 外部学生被静默剔除（0 关联）
    const hwTest = await createHomework(
      { classId: classA!.id, title: `${TAG}HwTest`, content: "t", contentFormat: 1, status: 0, creatorId: ctx.userId, studentIds: [studentB!.id] } as never,
      aCtx,
    );
    const linkedB = await prisma.homeworkStudent.count({ where: { homeworkId: hwTest.id, studentId: studentB!.id } });
    push("Case41 createHomework(classA, studentIds=[跨org studentB]) 剔除外部学生", "0", String(linkedB), linkedB === 0);
    await prisma.homeworkAttachment.deleteMany({ where: { homeworkId: hwTest.id } });
    await prisma.homeworkStudent.deleteMany({ where: { homeworkId: hwTest.id } });
    await prisma.homework.delete({ where: { id: hwTest.id } }).catch(() => null);

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({
      cases,
      total,
      passed,
      allOk: passed === total,
      testData: {
        orgA: orgA.id, orgB: orgB.id,
        classA: classA.id, classB: classB.id,
      },
    });
  } catch (e) {
    return serverError(e, "M2.5 批 4A 测试失败");
  } finally {
    try {
      if (attachmentB) await prisma.homeworkAttachment.delete({ where: { id: attachmentB.id } }).catch(() => null);
      if (homeworkStudentB) await prisma.homeworkStudent.delete({ where: { id: homeworkStudentB.id } }).catch(() => null);
      const hwIds = [homeworkA?.id, homeworkB?.id].filter((x): x is string => !!x);
      if (hwIds.length > 0) {
        await prisma.homeworkAttachment.deleteMany({ where: { homeworkId: { in: hwIds } } });
        await prisma.homeworkStudent.deleteMany({ where: { homeworkId: { in: hwIds } } });
        await prisma.homework.deleteMany({ where: { id: { in: hwIds } } });
      }
      if (attendanceB) await prisma.attendance.delete({ where: { id: attendanceB.id } }).catch(() => null);
      const schIds = [scheduleA?.id, scheduleB?.id].filter((x): x is string => !!x);
      // 先清 remedial（外键引用 schedule，否则删 schedule 报 FK）
      if (schIds.length > 0) await prisma.remedial.deleteMany({ where: { scheduleId: { in: schIds } } });
      if (schIds.length > 0) await prisma.schedule.deleteMany({ where: { id: { in: schIds } } });
      const clsIds = [classA?.id, classB?.id].filter((x): x is string => !!x);
      if (clsIds.length > 0) await prisma.class.deleteMany({ where: { id: { in: clsIds } } });
      const roomIds = [classroomA?.id, classroomB?.id].filter((x): x is string => !!x);
      if (roomIds.length > 0) await prisma.classroom.deleteMany({ where: { id: { in: roomIds } } });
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
      console.error("[dev-test-m2-5-batch4a-teaching cleanup]", cleanupErr);
    }
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
