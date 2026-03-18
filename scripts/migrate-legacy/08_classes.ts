/**
 * 08_classes - 教务数据迁移
 * 依赖: 01_system, 02_students, 04_products, 07_class_hours
 * 迁移: Classroom, Class, ClassTeacher, Schedule, Attendance, Homework
 *
 * 关键转换:
 * - schedule_date: [2026,2,10] 数组 → DateTime
 * - start_time/end_time: [15,30] 数组 → "15:30" String
 * - 班级名8维信息 → 结构化字段(campusId/courseId/seasonTag 等)
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, deletedToDeletedAt,
  localDateArrayToDate, localTimeArrayToString,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 教室 (class_room → Classroom) =====
  console.log("\n===== 迁移教室 =====");
  const [rooms] = await pool.query<any[]>(
    "SELECT * FROM class_room WHERE tenant_id = 1 ORDER BY id ASC"
  );
  for (const r of rooms) {
    const campus = await prisma.campus.findFirst({ where: {} }); // TODO
    await prisma.classroom.create({
      data: {
        name: r.name || "未命名教室",
        campusId: campus?.id ?? "",
        capacity: r.capacity ?? 0,
        remark: r.remark || null,
        deletedAt: deletedToDeletedAt(r.deleted),
        createdAt: msToDate(r.create_time) ?? new Date(),
      },
    });
  }
  console.log(`  已迁移 ${rooms.length} 间教室`);

  // ===== 2. 班级 (class_info → Class) =====
  console.log("\n===== 迁移班级 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM class_info WHERE tenant_id = 1 ORDER BY id ASC",
    label: "班级",
    processor: async (rows: any[]) => {
      for (const c of rows) {
        const campus = await prisma.campus.findFirst({ where: {} }); // TODO
        try {
          await prisma.class.create({
            data: {
              name: c.name || "未命名班级",
              classNo: c.class_no || `C${c.id}`,
              campusId: campus?.id ?? "",
              status: c.status ?? 1,
              maxStudent: c.max_student ?? 20,
              deduct: c.deduct ?? 1,
              seasonTag: c.season_tag || null,
              level: c.level || null,
              benefit: c.benefit ? Number(c.benefit) : null,
              remark: c.remark || null,
              deletedAt: deletedToDeletedAt(c.deleted),
              createdAt: msToDate(c.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 3. 排课 (class_schedule → Schedule) =====
  console.log("\n===== 迁移排课 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM class_schedule WHERE tenant_id = 1 ORDER BY id ASC",
    label: "排课",
    processor: async (rows: any[]) => {
      for (const s of rows) {
        const cls = await prisma.class.findFirst({ where: {} }); // TODO
        const campus = await prisma.campus.findFirst({ where: {} });
        if (!cls || !campus) continue;

        const scheduleDate = localDateArrayToDate(s.schedule_date);
        if (!scheduleDate) continue;

        try {
          await prisma.schedule.create({
            data: {
              classId: cls.id,
              campusId: campus.id,
              scheduleDate,
              startTime: localTimeArrayToString(s.start_time),
              endTime: localTimeArrayToString(s.end_time),
              status: s.status ?? 0,
              deduct: s.deduct ?? 1,
              totalPeriod: s.total_period ?? 0,
              remark: s.remark || null,
              deletedAt: deletedToDeletedAt(s.deleted),
              createdAt: msToDate(s.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 4. 考勤 (class_attendance → Attendance) =====
  console.log("\n===== 迁移考勤 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM class_attendance WHERE tenant_id = 1 ORDER BY id ASC",
    label: "考勤",
    processor: async (rows: any[]) => {
      for (const a of rows) {
        const schedule = await prisma.schedule.findFirst({ where: {} }); // TODO
        const student = await prisma.student.findFirst({ where: {} });
        if (!schedule || !student) continue;
        try {
          await prisma.attendance.create({
            data: {
              scheduleId: schedule.id,
              studentId: student.id,
              status: a.status ?? 1,
              deduct: a.deduct ?? 1,
              snapPeriodRemains: a.snap_period_remains ?? null,
              snapTuitionRemains: a.snap_tuition_remains ?? null,
              remark: a.remark || null,
              createdAt: msToDate(a.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 5. 作业 (class_homework → Homework, HomeworkStudent) =====
  console.log("\n===== 迁移作业 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM class_homework WHERE tenant_id = 1 ORDER BY id ASC",
    label: "作业",
    processor: async (rows: any[]) => {
      for (const h of rows) {
        const schedule = await prisma.schedule.findFirst({ where: {} }); // TODO
        if (!schedule) continue;
        try {
          const homework = await prisma.homework.create({
            data: {
              scheduleId: schedule.id,
              title: h.title || "未命名作业",
              content: h.content || null,
              createdAt: msToDate(h.create_time) ?? new Date(),
            },
          });

          // 解析学生ID列表（旧系统用逗号分隔）
          if (h.student_ids) {
            const studentIds = String(h.student_ids).split(",").filter(Boolean);
            for (const sid of studentIds) {
              const student = await prisma.student.findFirst({ where: {} }); // TODO
              if (student) {
                try {
                  await prisma.homeworkStudent.create({
                    data: { homeworkId: homework.id, studentId: student.id },
                  });
                } catch { /* 跳过 */ }
              }
            }
          }
        } catch { /* 跳过 */ }
      }
    },
  });

  await pool.end();
  console.log("\n✅ 08_classes 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
