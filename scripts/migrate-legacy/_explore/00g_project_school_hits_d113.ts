/**
 * 00g - 只读投影井岸113 学校命中数（复刻 03_students 匹配逻辑，不触发全链）
 * 用途：P6.3 定 minSchoolHits 门禁；零写。
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";
import { normalizeSchoolClass } from "../../../src/lib/school-class-normalize";
config({ path: ".env.development.local", override: true });

const DEPT = 113, CITY = "珠海";
const norm = (s: string) => s.trim().replace(/\s+/g, "");
const pickSchool = (ng: number | null, d: any): string | null => {
  const pick = (v: any) => (v && String(v).trim() ? String(v).trim() : null);
  if (ng !== null && ng <= -1) return pick(d.nursery_school);
  if (ng !== null && ng >= 1 && ng <= 6) return pick(d.primary_school);
  if (ng !== null && ng >= 7) return pick(d.middle_school);
  return pick(d.nursery_school) || pick(d.primary_school) || pick(d.middle_school) || pick(d.high_school);
};

async function main() {
  const aliasMap = new Map<string, { name: string; level: string }>();
  for (const l of readFileSync("scripts/migrate-legacy/school_alias_reviewed.d113.csv", "utf8").split("\n")) {
    if (!l || l.startsWith("#") || l.startsWith("dirty,")) continue;
    const [dirty, name, level] = l.split(",");
    if (!dirty || !name || !level) continue;
    aliasMap.set(norm(dirty), { name: name.trim(), level: level.trim() });
  }
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
  const dicts = await prisma.schoolDict.findMany({ where: { city: CITY }, select: { name: true, level: true } });
  await prisma.$disconnect();
  const dictByKey = new Set(dicts.map((d) => `${d.name}|${d.level}`));
  const missing = [...aliasMap].filter(([, v]) => !dictByKey.has(`${v.name}|${v.level}`));
  if (missing.length) console.log("⚠️ 别名表未命中字典:", missing.map(([d, v]) => `${d}→${v.name}(${v.level})`));
  console.log(`reviewed.d113 条目=${aliasMap.size}（全命中字典=${missing.length === 0}）`);

  const conn = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  const sub = `SELECT student_id FROM student_student_dept WHERE dept_id=${DEPT} AND deleted=0`;
  const [rows] = await conn.query<any[]>(
    `SELECT si.id, sd.grade, sd.classes, sd.nursery_school, sd.primary_school, sd.middle_school, sd.high_school
     FROM student_info si LEFT JOIN student_detail sd ON sd.student_id=si.id AND sd.deleted=0
     WHERE si.id IN (${sub}) AND si.deleted=0 ORDER BY si.id`);
  await conn.end();

  let withSchool = 0, hasDirty = 0, noMatch = 0;
  const missDirty = new Map<string, number>();
  for (const r of rows) {
    const { normalizedGrade } = normalizeSchoolClass({ grade: r.grade, schoolClass: r.classes });
    const dirty = pickSchool(normalizedGrade, r);
    if (!dirty) continue;
    hasDirty++;
    const m = aliasMap.get(norm(dirty));
    if (m && dictByKey.has(`${m.name}|${m.level}`)) withSchool++;
    else { noMatch++; missDirty.set(dirty, (missDirty.get(dirty) || 0) + 1); }
  }
  console.log(`\n待迁学生=${rows.length} | 有学校脏名=${hasDirty} | ✅命中=${withSchool} | ✗未匹配=${noMatch}`);
  console.log(`命中率(占有脏名)=${(withSchool / hasDirty * 100).toFixed(1)}%`);
  console.log(`\n未匹配 Top20（脏名|学生数，定增量复核优先级）:`);
  [...missDirty.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).forEach(([d, c]) => console.log(`  ${c}\t${d}`));
}
main().catch((e) => { console.error("❌", e); process.exit(1); });
