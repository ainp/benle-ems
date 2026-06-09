/**
 * 08b_class_students - 班级学生迁移（Phase 8 教务层）
 *
 * 旧 classes_student（按 classes_info.dept 过滤，deleted=0）→ 新 ClassStudent。
 * 核心：**关联键 classes_id/student_id 旧库 100% 齐全**（不依赖 order_id，新模型本就不需要）。
 * 依赖 idmap：08a_classes(class) · 03_students(student)
 * 幂等：@@unique([classId, studentId]) upsert。无独立 idmap（下游无需引用 ClassStudent.id）。
 *
 * 状态映射（system_dict_data classes_student_status）：1在读→1 ; 其余(0/2/3/4/5/6 未就读/暂停/退出/退费/调班/其它)→2已退课
 * RLS：class_students 不在 RLS 清单（经 class.classId 间接隔离），无 organizationId 字段。
 *
 *   npx tsx scripts/migrate-legacy/08b_class_students.ts --dept=114            # dry-run dev
 *   npx tsx scripts/migrate-legacy/08b_class_students.ts --dept=114 --apply    # 写 dev
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertNotLiveRerun,
} from "./lib/etl";

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);

/** classes_student.status → ClassStudent.status（1在读→1；其余→2已退课） */
const mapStudentStatus = (s: unknown): number => (Number(s) === 1 ? 1 : 2);

async function main() {
  const opts = parseEtlOptions("08b_class_students", { boolFlags: ["--force-rerun"] });
  banner(opts);
  ensureProdBackup(opts);

  const TARGET_DEPT = opts.deptId;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const classMap = idmap.loadFrom("08a_classes").class ?? {};
  const studentMap = idmap.loadFrom("03_students").student ?? {};
  if (Object.keys(classMap).length === 0) throw new Error("缺 08a_classes idmap（先跑 08a --apply）");
  if (Object.keys(studentMap).length === 0) throw new Error("缺 03_students idmap（先跑 03 --apply）");

  // 旧库：本校区班级下的学生记录
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT cs.id, cs.student_id, cs.classes_id, cs.status, cs.create_time
     FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
     WHERE cs.deleted=0 AND ci.deleted=0 AND ci.dept_id=? ORDER BY cs.id ASC`, [TARGET_DEPT]);
  await legacy.end();
  console.log(`\n旧库 dept ${TARGET_DEPT} 班级学生数: ${rows.length}`);
  if (rows.length === 0) throw new Error("旧库未查到班级学生");

  const prisma = getPrisma(opts);
  const stats = { created: 0, updated: 0, skipNoClass: 0, skipNoStudent: 0, statusDist: {} as Record<number, number> };
  let processed = 0;
  try {
    // 🛡 已上线防误重跑守卫：update 会把已迁学员状态覆盖为旧库值（回退上线后的退课/复课等状态变更）
    const existingCS = await prisma.classStudent.count({ where: { classId: { in: Object.values(classMap) } } });
    assertNotLiveRerun(opts, existingCS, "条班级学生", "把已迁学员状态覆盖为旧库值（回退上线后的退课/复课/调班等状态变更）");
    await runInTx(prisma, opts, async (tx) => {
      for (const r of rows) {
        const classId = classMap[String(r.classes_id)];
        const studentId = studentMap[String(r.student_id)];
        if (!classId) { stats.skipNoClass++; continue; }
        if (!studentId) { stats.skipNoStudent++; continue; } // 跨校区学生未迁本校区时
        const status = mapStudentStatus(r.status);
        stats.statusDist[status] = (stats.statusDist[status] ?? 0) + 1;

        // 幂等：复合唯一键 upsert
        const existing = await tx.classStudent.findUnique({
          where: { classId_studentId: { classId, studentId } }, select: { id: true },
        });
        if (existing) {
          await tx.classStudent.update({ where: { id: existing.id }, data: { status } });
          stats.updated++;
        } else {
          await tx.classStudent.create({
            data: { classId, studentId, status, createdAt: toDate(r.create_time) ?? new Date() },
          });
          stats.created++;
        }
        processed++;
      }

      // 数量门禁：迁入 + 跳过 == 旧库行数（无静默丢失）
      const accounted = stats.created + stats.updated + stats.skipNoClass + stats.skipNoStudent;
      if (accounted !== rows.length) {
        throw new Error(`计数不平：处理 ${accounted} ≠ 旧库 ${rows.length}，事务回滚`);
      }
      console.log(`   ✅ 计数门禁：迁入 ${stats.created + stats.updated} + 跳过 ${stats.skipNoClass + stats.skipNoStudent} = 旧库 ${rows.length}`);
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新 ${stats.updated} / 处理 ${processed}`);
    console.log(`  状态分布(新): ${JSON.stringify(stats.statusDist)}  （1在读/2已退课）`);
    console.log(`  跳过: 班级未命中 ${stats.skipNoClass} / 学生未迁(跨校区) ${stats.skipNoStudent}`);
    if (opts.apply) { idmap.save(); console.log(`\n✅ 已写入 ${opts.target}`); }
    else console.log(`\n🟢 dry-run 完成（已回滚未落库）。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
