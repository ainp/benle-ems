/** 07i - classes_teacher 角色字段(course_type/type)语义探查（只读） */
import { getLegacyConn } from "../lib/etl";
const DEPT = 114;
async function main() {
  const c = await getLegacyConn();
  console.log("✅ 已连接旧库（只读）\n");

  console.log("===== course_type × type 组合分布（dept=114）=====");
  const [combo] = await c.query<any[]>(`
    SELECT ct.course_type, ct.type, COUNT(*) n
    FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id
    WHERE ct.deleted=0 AND ci.deleted=0 AND ci.dept_id=?
    GROUP BY ct.course_type, ct.type ORDER BY ct.course_type, ct.type`, [DEPT]);
  for (const r of combo) console.log(`  course_type=${r.course_type} type=${r.type}: ${r.n}`);

  console.log("\n===== 每班教师数分布（看主讲是否唯一）=====");
  const [perClass] = await c.query<any[]>(`
    SELECT teachers_per_class, COUNT(*) classes FROM (
      SELECT ct.classes_id, COUNT(*) teachers_per_class
      FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id
      WHERE ct.deleted=0 AND ci.deleted=0 AND ci.dept_id=?
      GROUP BY ct.classes_id
    ) x GROUP BY teachers_per_class ORDER BY teachers_per_class`, [DEPT]);
  for (const r of perClass) console.log(`  每班 ${r.teachers_per_class} 个教师记录: ${r.classes} 个班`);

  console.log("\n===== 字典 system_dict_data 中 course_type / teacher 相关 =====");
  const [dict] = await c.query<any[]>(`
    SELECT dict_type, value, label FROM system_dict_data
    WHERE dict_type LIKE '%course_type%' OR dict_type LIKE '%teacher%' OR label LIKE '%主讲%' OR label LIKE '%助教%'
    ORDER BY dict_type, value`).catch(() => [[]] as any);
  for (const d of dict) console.log(`  [${d.dict_type}] ${d.value} = ${d.label}`);

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
