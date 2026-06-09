/**
 * 08e_attendances - 考勤迁移（Phase 8 教务层，量大走分批 createMany）
 *
 * 旧 classes_attendance（按 classes_info.dept 过滤，deleted=0）→ 新 Attendance。
 * 依赖 idmap：08d_schedules(schedule) · 03_students(student) · 01_org_campus(org)
 * 不写 idmap（下游无引用）。
 *
 * 幂等：先删后插（删本校区已迁考勤 by scheduleId ∈ 08d 集合，再分批插）。
 * 状态映射（system_dict_data classes_attendance_status）：0未点名→0 / 1到课→1 / 2迟到→2 / 3请假→3 / 4缺课→4 / 5已补课→1到课
 *   ⚠️ 实测有 status 6/7/8（占 ~2.6%，超出官方字典 0-5），保守归 0 并 log 计数（不静默）。
 * attendances 受 RLS → organizationId 必填 + 末尾总 RLS 可见性验证。
 *
 * 性能：42549 行单事务必超时，故分批 createMany（非单事务，逐批 commit + 先删后插幂等支持重跑）。
 *
 *   npx tsx scripts/migrate-legacy/08e_attendances.ts --dept=114            # dry-run dev
 *   npx tsx scripts/migrate-legacy/08e_attendances.ts --dept=114 --apply    # 写 dev
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, assertVisibleInTx, assertNotLiveRerun,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import type { Prisma } from "@prisma/client";

const yuanToFen = (v: unknown): number => Math.round((Number(v) || 0) * 100);
const toInt = (v: unknown): number => Math.round(Number(v) || 0);
const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);

/** classes_attendance.status → Attendance.status（6/7/8 超字典→保守归 0） */
function mapAttendanceStatus(s: unknown, stats: { unknownStatus: number }): number {
  switch (Number(s)) {
    case 1: return 1; // 到课
    case 2: return 2; // 迟到
    case 3: return 3; // 请假
    case 4: return 4; // 缺课
    case 5: return 1; // 已补课 → 到课
    case 0: return 0; // 未点名
    default: stats.unknownStatus++; return 0; // 6/7/8 未知，保守置未点名
  }
}

async function main() {
  const opts = parseEtlOptions("08e_attendances", { boolFlags: ["--force-rerun", "--orphans-only"] });
  const forceRerun = process.argv.includes("--force-rerun");
  // --orphans-only：仅补「跨校区借读」缺失考勤（本校区 03 idmap 未命中、全局命中），纯增量、不删存量、跳过守卫。
  const orphansOnly = process.argv.includes("--orphans-only");
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const orgId = idmap.loadFrom("01_org_campus").org?.[cfg.orgCode];
  const scheduleMap = idmap.loadFrom("08d_schedules").schedule ?? {};
  const studentMap = idmap.loadFrom("03_students").student ?? {};
  // 跨校区借读兜底：本校区班级排课的考勤中，学籍挂他 dept 的学生连到其所属 dept 已建 Student。
  const globalStudentMap = idmap.loadGlobalStudentMap();
  if (!orgId) throw new Error("缺 01_org_campus idmap");
  if (Object.keys(scheduleMap).length === 0) throw new Error("缺 08d_schedules idmap（先跑 08d --apply）");

  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT ca.* FROM classes_attendance ca JOIN classes_info ci ON ci.id=ca.classes_id
     WHERE ca.deleted=0 AND ci.deleted=0 AND ci.dept_id=? ORDER BY ca.id ASC`, [opts.deptId]);
  await legacy.end();
  console.log(`\n旧库 dept ${opts.deptId} 考勤数: ${rows.length}`);
  if (rows.length === 0) throw new Error("旧库未查到考勤");

  // 构建 data（跳过未命中 schedule/student）
  const stats = { skipNoSched: 0, skipNoStu: 0, crossCampus: 0, skipLocal: 0, unknownStatus: 0, statusDist: {} as Record<number, number> };
  const data: Prisma.AttendanceCreateManyInput[] = [];
  for (const r of rows) {
    const scheduleId = scheduleMap[String(r.schedule_id)];
    if (!scheduleId) { stats.skipNoSched++; continue; }
    // 学生解析：本校区优先；未命中走跨校区借读全局兜底。
    let studentId = studentMap[String(r.student_id)];
    let isCross = false;
    if (!studentId) { studentId = globalStudentMap[String(r.student_id)]; if (studentId) isCross = true; }
    if (!studentId) { stats.skipNoStu++; continue; } // 全局也无：学籍 dept 不在迁移范围
    if (orphansOnly && !isCross) { stats.skipLocal++; continue; } // 增量模式只补借读
    if (isCross) stats.crossCampus++;
    const status = mapAttendanceStatus(r.status, stats);
    stats.statusDist[status] = (stats.statusDist[status] ?? 0) + 1;
    data.push({
      no: r.no ? String(r.no) : `LA${r.id}`,
      scheduleId, studentId, status, organizationId: orgId,
      deduct: toInt(r.deduct),
      snapPeriodRemains: r.snap_period_remains == null ? null : toInt(r.snap_period_remains),
      snapTuitionRemains: r.snap_tuition_remains == null ? null : yuanToFen(r.snap_tuition_remains),
      remark: r.remark ? String(r.remark) : null,
      createdAt: toDate(r.create_time) ?? new Date(),
    });
  }
  console.log(`将迁入 ${data.length}（其中跨校区借读 ${stats.crossCampus}；跳过 无排课 ${stats.skipNoSched} / 无学生 ${stats.skipNoStu}${orphansOnly ? ` / 本校区存量(增量不碰) ${stats.skipLocal}` : ""}）`);
  console.log(`status 分布(新): ${JSON.stringify(stats.statusDist)}  （0未点名/1到课/2迟到/3请假/4缺课）`);
  console.log(`⚠️ 未知 status(旧6/7/8)归0: ${stats.unknownStatus}`);

  const prisma = getPrisma(opts);
  try {
    if (!opts.apply) {
      console.log(`\n🟢 dry-run 完成（未写库）。加 --apply 真正执行。`);
      return;
    }
    const newSchedIds = Object.values(scheduleMap);
    const BATCH = 2000;
    let inserted = 0;
    let toInsert = data;

    if (orphansOnly) {
      // 增量补迁：不删存量、不触守卫。仅插「DB 尚无」的借读考勤——用 no @unique 去重保证重跑幂等。
      const nos = data.map((d) => d.no as string);
      const existingNos = new Set<string>();
      for (let i = 0; i < nos.length; i += 5000) {
        const found = await prisma.attendance.findMany({
          where: { no: { in: nos.slice(i, i + 5000) } }, select: { no: true },
        });
        for (const f of found) existingNos.add(f.no);
      }
      toInsert = data.filter((d) => !existingNos.has(d.no as string));
      console.log(`\n增量补迁：借读考勤 ${data.length}，DB 已存在 ${existingNos.size}，待插 ${toInsert.length}（不删任何存量）`);
    } else {
      // 🛡 已上线防误重跑守卫：先删后插会连同**上线后新点的名**一并删除（首次迁移为 0 不触发）
      const existing = await prisma.attendance.count({ where: { scheduleId: { in: newSchedIds } } });
      assertNotLiveRerun(opts, existing, "条考勤", "先删后插，删掉上线后老师在新系统点的名再按旧库重写");
      // 先删后插（幂等）：清本校区已迁考勤（by scheduleId ∈ 08d 集合）
      const del = await prisma.attendance.deleteMany({ where: { scheduleId: { in: newSchedIds } } });
      console.log(`\n清理旧迁入考勤: ${del.count}${forceRerun ? "（--force-rerun 强制重迁）" : ""}`);
    }

    // 分批 createMany
    for (let i = 0; i < toInsert.length; i += BATCH) {
      const chunk = toInsert.slice(i, i + BATCH);
      const r = await prisma.attendance.createMany({ data: chunk });
      inserted += r.count;
      console.log(`  批 ${Math.floor(i / BATCH) + 1}/${Math.ceil(toInsert.length / BATCH)}: +${r.count}（累计 ${inserted}/${toInsert.length}）`);
    }

    // 末尾 RLS 可见性验证（attendances 受 RLS）。增量模式只验本批新插的 no 可见，避免与存量全量混算。
    await prisma.$transaction(async (tx) => {
      await assertVisibleInTx(tx, orgId, async (t) => {
        if (orphansOnly) {
          const newNos = toInsert.map((d) => d.no as string);
          const v = await t.$queryRawUnsafe<{ n: number }[]>(
            `SELECT COUNT(*)::int n FROM attendances WHERE "no" = ANY($1::text[])`, newNos);
          return [{ label: "本批借读 attendances 在 org 上下文可见", actual: Number(v[0].n), expected: inserted }];
        }
        const v = await t.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM attendances WHERE "scheduleId" = ANY($1::text[])`, newSchedIds);
        return [{ label: "本校区 attendances 在 org 上下文可见", actual: Number(v[0].n), expected: inserted }];
      });
    });

    console.log(`\n✅ 已写入 ${inserted} 考勤到 ${opts.target}`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
