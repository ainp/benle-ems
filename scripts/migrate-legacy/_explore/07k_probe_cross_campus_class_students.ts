/**
 * 07k_probe_cross_campus_class_students - 量化「跨校区学生」班级关系/考勤被永久跳过的规模
 *
 * 背景：08b/08e 用本校区 03_students idmap（student_student_dept.dept_id=本dept）。
 * 若一条 classes_student 的班级在 dept A，但该 student 未关联 dept A（student_student_dept 无 A 行），
 * 则 dept A 迁移时 skipNoStudent，而该生所属 dept B 迁移时只迁 B 的班级——此关系永久不被任何迁移覆盖 = 数据丢失。
 *
 * 本脚本只读旧库，逐 dept 量化：班级学生总数、孤儿(跨校区)数、其中学生主表存在(可迁)的数。
 *   npx tsx scripts/migrate-legacy/_explore/07k_probe_cross_campus_class_students.ts
 */
import { getLegacyConn } from "../lib/etl";

async function main() {
  const legacy = await getLegacyConn();

  // ① 逐 dept：班级学生总数 vs 跨校区孤儿（该生未关联本班所在 dept）
  const [byDept] = await legacy.query<any[]>(`
    SELECT ci.dept_id,
           COUNT(*) AS total_cs,
           SUM(CASE WHEN ssd.student_id IS NULL THEN 1 ELSE 0 END) AS orphan_cs,
           SUM(CASE WHEN ssd.student_id IS NULL AND si.id IS NOT NULL THEN 1 ELSE 0 END) AS orphan_migratable
    FROM classes_student cs
    JOIN classes_info ci ON ci.id = cs.classes_id AND ci.deleted = 0
    LEFT JOIN student_student_dept ssd
           ON ssd.student_id = cs.student_id AND ssd.dept_id = ci.dept_id AND ssd.deleted = 0
    LEFT JOIN student_info si ON si.id = cs.student_id AND si.deleted = 0
    WHERE cs.deleted = 0
    GROUP BY ci.dept_id
    ORDER BY ci.dept_id`);

  console.log("\n=== ① 班级学生：跨校区孤儿规模（逐 dept）===");
  console.log("dept_id | 班级学生总 | 跨校区孤儿 | 其中主表存在(本可迁) ");
  let sumTotal = 0, sumOrphan = 0, sumMig = 0;
  for (const r of byDept) {
    sumTotal += Number(r.total_cs); sumOrphan += Number(r.orphan_cs); sumMig += Number(r.orphan_migratable);
    console.log(`${String(r.dept_id).padEnd(7)} | ${String(r.total_cs).padStart(10)} | ${String(r.orphan_cs).padStart(10)} | ${String(r.orphan_migratable).padStart(20)}`);
  }
  console.log(`合计    | ${String(sumTotal).padStart(10)} | ${String(sumOrphan).padStart(10)} | ${String(sumMig).padStart(20)}`);

  // ② 孤儿学生：他们到底关联了哪些 dept（看是否「真跨校区」还是「完全没 dept 关联」）
  const [orphanDeptDist] = await legacy.query<any[]>(`
    SELECT cnt_dept AS 关联dept数, COUNT(*) AS 孤儿学生数 FROM (
      SELECT cs.student_id, COUNT(DISTINCT ssd2.dept_id) AS cnt_dept
      FROM classes_student cs
      JOIN classes_info ci ON ci.id = cs.classes_id AND ci.deleted = 0
      LEFT JOIN student_student_dept ssd
             ON ssd.student_id = cs.student_id AND ssd.dept_id = ci.dept_id AND ssd.deleted = 0
      LEFT JOIN student_student_dept ssd2 ON ssd2.student_id = cs.student_id AND ssd2.deleted = 0
      WHERE cs.deleted = 0 AND ssd.student_id IS NULL
      GROUP BY cs.student_id
    ) t GROUP BY cnt_dept ORDER BY cnt_dept`);
  console.log("\n=== ② 孤儿学生按「其实际关联 dept 数」分布（0=完全无 dept 关联）===");
  for (const r of orphanDeptDist) console.log(`  关联 ${r.关联dept数} 个 dept 的孤儿学生: ${r.孤儿学生数}`);

  // ③ 考勤孤儿：跨校区学生在该班的考勤记录数
  const [att] = await legacy.query<any[]>(`
    SELECT ci.dept_id, COUNT(*) AS orphan_att
    FROM classes_attendance ca
    JOIN classes_schedule sch ON sch.id = ca.schedule_id AND sch.deleted = 0
    JOIN classes_info ci ON ci.id = sch.classes_id AND ci.deleted = 0
    LEFT JOIN student_student_dept ssd
           ON ssd.student_id = ca.student_id AND ssd.dept_id = ci.dept_id AND ssd.deleted = 0
    WHERE ca.deleted = 0 AND ssd.student_id IS NULL
    GROUP BY ci.dept_id ORDER BY ci.dept_id`);
  console.log("\n=== ③ 考勤：跨校区孤儿记录（逐 dept）===");
  let sumAtt = 0;
  for (const r of att) { sumAtt += Number(r.orphan_att); console.log(`  dept ${r.dept_id}: ${r.orphan_att}`); }
  console.log(`  孤儿考勤合计: ${sumAtt}`);

  await legacy.end();
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
