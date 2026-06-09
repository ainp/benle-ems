/**
 * 08d_schedules - 排课迁移（Phase 8 教务层）
 *
 * 旧 classes_schedule（按 classes_info.dept 过滤，deleted=0）→ 新 Schedule。
 * 依赖 idmap：08a_classes(class) · 01_org_campus(dept/org) · 02_users(teacher/assistant) · 06c_classrooms(classroom)
 * 写 idmap：schedule(旧 classes_schedule.id → 新 Schedule.id)，供 08e 考勤引用。
 *
 * 状态映射（system_dict_data schedule_status）：0未上课→0未开始 / 1已上课→1已完成 / 2暂停→0未开始 / 3已取消→2已取消
 * 时间：MySQL TIME "HH:mm:ss" → VarChar(5) "HH:mm"
 * schedules 受 RLS → organizationId 必填 + assertVisibleInTx 门禁。
 *
 *   npx tsx scripts/migrate-legacy/08d_schedules.ts --dept=114            # dry-run dev
 *   npx tsx scripts/migrate-legacy/08d_schedules.ts --dept=114 --apply    # 写 dev
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx, assertNotLiveRerun,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import type { Prisma } from "@prisma/client";

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const toInt = (v: unknown): number => Math.round(Number(v) || 0);
const hhmm = (v: unknown): string | null => (v ? String(v).slice(0, 5) : null); // TIME → "HH:mm"

/** classes_schedule.status → Schedule.status */
function mapScheduleStatus(s: unknown): number {
  switch (Number(s)) {
    case 1: return 1; // 已上课 → 已完成
    case 3: return 2; // 已取消 → 已取消
    case 0: case 2: default: return 0; // 未上课/暂停 → 未开始
  }
}

async function main() {
  const opts = parseEtlOptions("08d_schedules", { boolFlags: ["--force-rerun"] });
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const TARGET_DEPT = opts.deptId;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const orgMap = idmap.loadFrom("01_org_campus");
  const classMap = idmap.loadFrom("08a_classes").class ?? {};
  const userMap = idmap.loadFrom("02_users").user ?? {};
  const roomMap = idmap.loadFrom("06c_classrooms").classroom ?? {};
  const orgId = orgMap.org?.[cfg.orgCode];
  const campusId = orgMap.dept?.[String(TARGET_DEPT)];
  if (!orgId || !campusId) throw new Error("缺 01_org_campus idmap");
  if (Object.keys(classMap).length === 0) throw new Error("缺 08a_classes idmap（先跑 08a --apply）");

  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT sc.* FROM classes_schedule sc JOIN classes_info ci ON ci.id=sc.classes_id
     WHERE sc.deleted=0 AND ci.deleted=0 AND ci.dept_id=? ORDER BY sc.id ASC`, [TARGET_DEPT]);
  await legacy.end();
  console.log(`\n旧库 dept ${TARGET_DEPT} 排课数: ${rows.length}`);
  if (rows.length === 0) throw new Error("旧库未查到排课");

  const prisma = getPrisma(opts);
  const stats = { created: 0, updated: 0, skipNoClass: 0, noTeacher: 0, noRoom: 0, statusDist: {} };
  const createdIds = [];
  try {
    // 🛡 已上线防误重跑守卫：update 用旧库值覆盖已迁排课（回退上线后的改期/改时间/换教师·教室/改状态）
    const existingSched = await prisma.schedule.count({ where: { campusId, deletedAt: null } });
    assertNotLiveRerun(opts, existingSched, "条排课", "用旧库值覆盖已迁排课（回退上线后的改期/改时间/换教师·教室/改状态）");
    await runInTx(prisma, opts, async (tx) => {
      for (const r of rows) {
        const classId = classMap[String(r.classes_id)];
        if (!classId) { stats.skipNoClass++; continue; } // 指向未迁班级（不应发生，已 ci.deleted=0 对齐）
        const teacherId = r.teacher_id ? (userMap[String(r.teacher_id)] ?? null) : null;
        const assistantId = r.assistant_id ? (userMap[String(r.assistant_id)] ?? null) : null;
        const classroomId = r.classroom_id ? (roomMap[String(r.classroom_id)] ?? null) : null;
        if (!teacherId) stats.noTeacher++;
        if (!classroomId) stats.noRoom++;
        const status = mapScheduleStatus(r.status);
        stats.statusDist[status] = (stats.statusDist[status] ?? 0) + 1;
        const start = hhmm(r.start_time) ?? "00:00";
        const end = hhmm(r.end_time) ?? start; // end 缺省兜底 start（schema endTime 必填）
        const no = r.no ? String(r.no) : `LS${r.id}`;

        const data: Prisma.ScheduleUncheckedCreateInput = {
          no, classId, campusId, organizationId: orgId,
          scheduleDate: new Date(r.schedule_date),
          startTime: start, endTime: end,
          teacherId, assistantId, classroomId,
          deduct: toInt(r.deduct) || 1,
          totalPeriod: toInt(r.students_count),
          status,
          remark: (r.topic ? String(r.topic) : null) || (r.remark ? String(r.remark) : null),
          createdAt: toDate(r.create_time) ?? new Date(),
        };

        let id = idmap.get("schedule", r.id);
        if (!id) {
          const dup = await tx.schedule.findFirst({ where: { no, deletedAt: null }, select: { id: true } });
          if (dup) id = dup.id;
        }
        if (id) { await tx.schedule.update({ where: { id }, data }); stats.updated++; }
        else { const s = await tx.schedule.create({ data }); id = s.id; stats.created++; }
        idmap.set("schedule", r.id, id);
        createdIds.push(id);
      }

      const accounted = stats.created + stats.updated + stats.skipNoClass;
      if (accounted !== rows.length) throw new Error(`计数不平：${accounted} ≠ ${rows.length}，回滚`);

      // RLS 可见性门禁（schedules 受 RLS；事务最后一步）
      await assertVisibleInTx(tx, orgId, async (t) => {
        const v = await t.$queryRawUnsafe(
          `SELECT COUNT(*)::int n FROM schedules WHERE id = ANY($1::text[])`, createdIds);
        return [{ label: "本批 schedules 在 org 上下文可见", actual: Number(v[0].n), expected: createdIds.length }];
      });
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新 ${stats.updated} / 跳过(无班) ${stats.skipNoClass}`);
    console.log(`  状态分布(新): ${JSON.stringify(stats.statusDist)}  （0未开始/1已完成/2已取消）`);
    console.log(`  未命中 teacher ${stats.noTeacher} / classroom ${stats.noRoom}`);
    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`); }
    else console.log(`\n🟢 dry-run 完成（已回滚未落库）。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
