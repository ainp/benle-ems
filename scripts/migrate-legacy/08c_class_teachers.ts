/**
 * 08c_class_teachers - 班级教师迁移（Phase 8 教务层）
 *
 * 旧 classes_teacher（按 classes_info.dept 过滤，deleted=0）→ 新 ClassTeacher。
 * 依赖 idmap：08a_classes(class) · 02_users(user)
 * 幂等：@@unique([classId, userId]) upsert。
 *
 * 角色映射（system_dict_data teacher_type：1班主任/2上课老师/3助教）→ ClassTeacher.type(1主讲/2助教)：
 *   3助教→2 ; 1班主任/2上课老师→1主讲（dept=114 实测全 type=2 上课老师，每班 1 主讲）
 * 旧 course_type（科目：英文/中文常规课）新模型无对应字段，丢弃。
 * RLS：class_teachers 不在 RLS 清单（经 class 间接隔离）。
 *
 *   npx tsx scripts/migrate-legacy/08c_class_teachers.ts --dept=114            # dry-run dev
 *   npx tsx scripts/migrate-legacy/08c_class_teachers.ts --dept=114 --apply    # 写 dev
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertNotLiveRerun,
} from "./lib/etl";

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
/** 旧 teacher_type → 新 ClassTeacher.type（3助教→2；其余→1主讲） */
const mapTeacherType = (t: unknown): number => (Number(t) === 3 ? 2 : 1);

async function main() {
  const opts = parseEtlOptions("08c_class_teachers", { boolFlags: ["--force-rerun"] });
  banner(opts);
  ensureProdBackup(opts);

  const TARGET_DEPT = opts.deptId;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const classMap = idmap.loadFrom("08a_classes").class ?? {};
  const userMap = idmap.loadFrom("02_users").user ?? {};
  if (Object.keys(classMap).length === 0) throw new Error("缺 08a_classes idmap（先跑 08a --apply）");
  if (Object.keys(userMap).length === 0) throw new Error("缺 02_users idmap（先跑 02 --apply）");

  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT ct.id, ct.classes_id, ct.user_id, ct.type, ct.course_type, ct.remark, ct.create_time
     FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id
     WHERE ct.deleted=0 AND ci.deleted=0 AND ci.dept_id=? ORDER BY ct.id ASC`, [TARGET_DEPT]);
  await legacy.end();
  console.log(`\n旧库 dept ${TARGET_DEPT} 班级教师数: ${rows.length}`);
  if (rows.length === 0) throw new Error("旧库未查到班级教师");

  const prisma = getPrisma(opts);
  const stats = { created: 0, updated: 0, skipNoClass: 0, skipNoUser: 0, typeDist: {} as Record<number, number> };
  try {
    // 🛡 已上线防误重跑守卫：update 会覆盖已迁教师配置（回退上线后的主讲/助教调整）
    const existingCT = await prisma.classTeacher.count({ where: { classId: { in: Object.values(classMap) } } });
    assertNotLiveRerun(opts, existingCT, "条班级教师", "覆盖已迁教师配置（回退上线后的主讲/助教/备注调整）");
    await runInTx(prisma, opts, async (tx) => {
      for (const r of rows) {
        const classId = classMap[String(r.classes_id)];
        const userId = userMap[String(r.user_id)];
        if (!classId) { stats.skipNoClass++; continue; }
        if (!userId) { stats.skipNoUser++; continue; } // 跨校区教师未迁本校区时
        const type = mapTeacherType(r.type);
        stats.typeDist[type] = (stats.typeDist[type] ?? 0) + 1;

        const existing = await tx.classTeacher.findUnique({
          where: { classId_userId: { classId, userId } }, select: { id: true },
        });
        if (existing) {
          await tx.classTeacher.update({ where: { id: existing.id }, data: { type, remark: (r.remark as string) || null } });
          stats.updated++;
        } else {
          await tx.classTeacher.create({
            data: { classId, userId, type, remark: (r.remark as string) || null, createdAt: toDate(r.create_time) ?? new Date() },
          });
          stats.created++;
        }
      }

      const accounted = stats.created + stats.updated + stats.skipNoClass + stats.skipNoUser;
      if (accounted !== rows.length) throw new Error(`计数不平：${accounted} ≠ ${rows.length}，回滚`);
      console.log(`   ✅ 计数门禁：迁入 ${stats.created + stats.updated} + 跳过 ${stats.skipNoClass + stats.skipNoUser} = ${rows.length}`);
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新 ${stats.updated}`);
    console.log(`  角色分布(新): ${JSON.stringify(stats.typeDist)}  （1主讲/2助教）`);
    console.log(`  跳过: 班级未命中 ${stats.skipNoClass} / 教师未迁 ${stats.skipNoUser}`);
    if (opts.apply) console.log(`\n✅ 已写入 ${opts.target}`);
    else console.log(`\n🟢 dry-run 完成（已回滚未落库）。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
