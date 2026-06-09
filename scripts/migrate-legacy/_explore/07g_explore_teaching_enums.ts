/**
 * 07g - 教务层状态枚举语义探查（只读）
 *
 * 目的：拿到 classes_info.status / classes_schedule.status / classes_attendance.status+absent_type
 *   的**官方字典语义**（芋道 system_dict_data）+ 数据特征佐证，建准确的旧→新状态映射表。
 *
 * ⚠️ 旧库严格只读。
 *   npx tsx scripts/migrate-legacy/_explore/07g_explore_teaching_enums.ts
 */
import { getLegacyConn } from "../lib/etl";

const DEPT = 114;

async function main() {
  const c = await getLegacyConn();
  console.log("✅ 已连接旧库（只读）\n");

  // ---------- 1. 芋道数据字典：classes 相关枚举 ----------
  console.log("===== system_dict_data 中 classes/排课/考勤相关字典 =====");
  const [dicts] = await c.query<any[]>(`
    SELECT dict_type, value, label, sort FROM system_dict_data
    WHERE dict_type LIKE '%class%' OR dict_type LIKE '%schedule%' OR dict_type LIKE '%attend%'
       OR dict_type LIKE '%absent%' OR label LIKE '%开课%' OR label LIKE '%结班%'
       OR label LIKE '%到课%' OR label LIKE '%缺课%' OR label LIKE '%请假%'
    ORDER BY dict_type, sort`).catch((e) => { console.log("  字典查询异常:", e.message); return [[]] as any; });
  let lastType = "";
  for (const d of dicts) {
    if (d.dict_type !== lastType) { console.log(`\n  [${d.dict_type}]`); lastType = d.dict_type; }
    console.log(`    ${String(d.value).padEnd(4)} = ${d.label}`);
  }

  // ---------- 2. classes_info.status 特征佐证（end_time 是否已过 + 学生数）----------
  console.log("\n\n===== classes_info.status 数据特征（dept=114）=====");
  const [ciFeat] = await c.query<any[]>(`
    SELECT status, COUNT(*) n,
           SUM(end_time < NOW()) ended,
           SUM(end_time >= NOW()) ongoing,
           SUM(start_time > NOW()) not_started,
           ROUND(AVG(student_count),1) avg_students
    FROM classes_info WHERE deleted=0 AND dept_id=? GROUP BY status ORDER BY status`, [DEPT]);
  console.log("  status | 数量 | 已结束(end<now) | 进行中(end>=now) | 未开课(start>now) | 平均学生数");
  for (const r of ciFeat) {
    console.log(`    ${r.status}    |  ${String(r.n).padEnd(3)} |   ${String(r.ended).padEnd(4)}        |   ${String(r.ongoing).padEnd(4)}          |   ${String(r.not_started).padEnd(4)}         | ${r.avg_students}`);
  }

  // ---------- 3. classes_schedule.status + type 语义 ----------
  console.log("\n===== classes_schedule.status × type（dept=114）=====");
  const [scF] = await c.query<any[]>(`
    SELECT sc.status, sc.type, COUNT(*) n,
           SUM(sc.schedule_date < CURDATE()) past, SUM(sc.schedule_date >= CURDATE()) future
    FROM classes_schedule sc JOIN classes_info ci ON ci.id=sc.classes_id
    WHERE sc.deleted=0 AND ci.dept_id=? GROUP BY sc.status, sc.type ORDER BY sc.status, sc.type`, [DEPT]);
  console.log("  status | type | 数量 | 过去日期 | 未来日期");
  for (const r of scF) console.log(`    ${r.status}    |  ${r.type}   | ${String(r.n).padEnd(4)} | ${String(r.past).padEnd(4)} | ${r.future}`);

  // ---------- 4. classes_attendance status×absent_type 详解 ----------
  console.log("\n===== classes_attendance.status / absent_type 各自分布（dept=114）=====");
  const [caS] = await c.query<any[]>(`
    SELECT ca.status s, COUNT(*) n FROM classes_attendance ca JOIN classes_info ci ON ci.id=ca.classes_id
    WHERE ca.deleted=0 AND ci.dept_id=? GROUP BY ca.status ORDER BY ca.status`, [DEPT]);
  console.log("  [status 单列] 0未点名/1到课/2迟到/3请假/4缺课/5已补课"); for (const r of caS) console.log(`    status=${r.s}: ${r.n}`);
  const [caA] = await c.query<any[]>(`
    SELECT ca.absent_type at, COUNT(*) n FROM classes_attendance ca JOIN classes_info ci ON ci.id=ca.classes_id
    WHERE ca.deleted=0 AND ci.dept_id=? GROUP BY ca.absent_type ORDER BY ca.absent_type`, [DEPT]);
  console.log("  [absent_type 单列]"); for (const r of caA) console.log(`    absent_type=${r.absent_type}: ${r.n}`);

  // ---------- 5. classes_info.season_tag 取值范围（确认 parseSeasonTag 覆盖）----------
  console.log("\n===== classes_info.season_tag 取值（dept=114，确认季节解析覆盖）=====");
  const [seasons] = await c.query<any[]>(`
    SELECT season_tag, COUNT(*) n FROM classes_info WHERE deleted=0 AND dept_id=? GROUP BY season_tag ORDER BY season_tag`, [DEPT]);
  for (const r of seasons) console.log(`    ${String(r.season_tag||"(null)").padEnd(18)}: ${r.n} 班`);

  await c.end();
  console.log("\n✅ 完成（只读，零写入）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
