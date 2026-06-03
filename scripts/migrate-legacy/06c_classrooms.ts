/**
 * 06c_classrooms - 教室迁移（Phase 4 配套，排课前置）
 *
 * 旧 classes_classroom_info（珠峰 dept_id=114，8 间）→ 新 Classroom。
 * 依赖：01_org_campus 的 idmap.dept[114] → campusId。
 * 写 idmap：classroom:旧id → 新cuid（供未来排课/班级阶段引用）。
 *
 *   npx tsx scripts/migrate-legacy/06c_classrooms.ts                  # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06c_classrooms.ts --apply          # 写 dev
 *   npx tsx scripts/migrate-legacy/06c_classrooms.ts --prod --apply   # 写 prod
 *
 * 关键决策（2026-05-29）：
 *  - status 统一 → 1（空闲）。新 Classroom.status 是 1=空闲/2=使用中 的【动态态】，
 *    由排课逻辑运行时驱动。迁移快照时排课/班级尚未迁，无任何班占用教室，
 *    从旧库硬搬"使用中"(2) 无意义且误导，故统一初始化为空闲。
 *  - 仅迁 dept_id=114（与本轮单校区范围一致）。
 *  - classrooms 不受 RLS（骨架/配置表），故用"唯一性"断言而非 assertVisibleInTx。
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx,
} from "./lib/etl";

// TARGET_DEPT 改由 main 内 opts.deptId 提供（--dept 参数化）

async function main() {
  const opts = parseEtlOptions("06c_classrooms");
  banner(opts);
  ensureProdBackup(opts);

  const TARGET_DEPT = opts.deptId;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const orgMap = idmap.loadFrom("01_org_campus");
  const campusId = orgMap.dept?.[String(TARGET_DEPT)];
  if (!campusId) {
    throw new Error(`缺 01_org_campus 的 dept ${TARGET_DEPT} → campusId（请先跑 01_org_campus --apply）`);
  }
  console.log(`\n📋 目标 campusId = ${campusId}（旧 dept ${TARGET_DEPT}）`);

  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT id, name, alias, type, sort, max_student, max_student_child, max_occupancy, proportion, status
     FROM classes_classroom_info WHERE deleted=0 AND dept_id=? ORDER BY sort, id`,
    [TARGET_DEPT],
  );
  await legacy.end();
  console.log(`\n旧库 dept ${TARGET_DEPT} 教室数: ${rows.length}`);
  if (rows.length === 0) throw new Error("旧库未查到该校区教室");

  // 字段映射预览
  console.log(`\n📋 字段映射预览（status 统一 → 1 空闲）:`);
  for (const r of rows) {
    console.log(
      `  旧id=${String(r.id).padEnd(5)} ${String(r.name).padEnd(10)} ` +
      `max=${r.max_student}/${r.max_student_child} occ=${r.max_occupancy} ` +
      `type=${r.type ?? "—"} sort=${r.sort} prop=${r.proportion} 旧status=${r.status}`,
    );
  }

  const prisma = getPrisma(opts);
  const stats = { created: 0, updated: 0 };
  try {
    await runInTx(prisma, opts, async (tx) => {
      for (const r of rows) {
        const data = {
          name: String(r.name),
          campusId,
          maxStudent: Number(r.max_student) || 0,
          maxStudentChild: Number(r.max_student_child) || 0,
          maxOccupancy: Number(r.max_occupancy) || 0,
          status: 1, // 统一空闲（见文件头决策）
          type: r.type == null ? null : Number(r.type),
          alias: r.alias ? String(r.alias) : null,
          sort: Number(r.sort) || 0,
          proportion: r.proportion == null ? null : parseFloat(String(r.proportion)),
        };

        // 幂等：idmap 优先；idmap 丢失则 DB 自然键 (campusId, name) 兜底，防重复插入
        let id = idmap.get("classroom", r.id);
        if (!id) {
          const dup = await tx.classroom.findFirst({
            where: { campusId, name: data.name, deletedAt: null },
            select: { id: true },
          });
          if (dup) id = dup.id;
        }
        if (id) {
          await tx.classroom.update({ where: { id }, data });
          stats.updated++;
        } else {
          const c = await tx.classroom.create({ data });
          id = c.id;
          stats.created++;
        }
        idmap.set("classroom", r.id, id);
      }

      // 唯一性断言（commit 前）：本校区下教室名不重复，且总数 == 旧库行数。
      // classrooms 不受 RLS，用此断言替代 assertVisibleInTx。
      const distinct = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT COUNT(DISTINCT name)::int n FROM classrooms WHERE "campusId"=$1 AND "deletedAt" IS NULL`,
        campusId,
      );
      const total = await tx.classroom.count({ where: { campusId, deletedAt: null } });
      console.log(`\n   校区教室：去重名 ${distinct[0].n} / 总数 ${total}`);
      if (distinct[0].n !== total) {
        throw new Error(`唯一性校验失败：教室名出现重复（去重 ${distinct[0].n} != 总数 ${total}），事务已回滚`);
      }
      // 旧库可能有重名教室（同 dept 多行同 name，如东莞 12 行→9 名），脚本按 (campusId,name) 自然键
      // 合并去重 → 应建数 = 旧库【去重名数】而非原始行数。门禁用去重名数，否则重名校区 total < rows.length 误报回滚。
      const distinctOldNames = new Set(rows.map((r) => String(r.name))).size;
      if (distinctOldNames < rows.length) {
        console.log(`   ⚠ 旧库 ${rows.length} 行教室含重名 → 按 (campusId,name) 合并为 ${distinctOldNames} 间`);
      }
      if (total < distinctOldNames) {
        throw new Error(`数量校验失败：迁入后教室数 ${total} < 旧库去重名 ${distinctOldNames}（旧库 ${rows.length} 行），事务已回滚`);
      }
      console.log(`   ✅ 唯一性校验：本校区教室名无重复`);
      console.log(`   ✅ 数量校验：教室数 ${total} >= 旧库去重名 ${distinctOldNames}`);
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新 ${stats.updated}`);
    if (opts.apply) {
      idmap.save();
      console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`);
    } else {
      console.log(`\n🟢 dry-run 完成：以上为将写入内容，已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
