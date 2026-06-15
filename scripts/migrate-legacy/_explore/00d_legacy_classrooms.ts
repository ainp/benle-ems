/**
 * 只读：旧库各 dept 教室数（deleted=0）+ 对比 dev idmap 已迁数 → 检出旧库迁移期变化
 *   npx tsx scripts/migrate-legacy/_explore/00d_legacy_classrooms.ts
 */
import { getLegacyConn } from "../lib/etl";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

async function main() {
  const c = await getLegacyConn();
  const [rows] = await c.query<any[]>(
    `SELECT dept_id, COUNT(*) n FROM classes_classroom_info WHERE deleted=0 GROUP BY dept_id ORDER BY dept_id`);
  await c.end();
  const legacyByDept = new Map<number, number>(rows.map((r) => [Number(r.dept_id), Number(r.n)]));

  const depts = [114, 113, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127];
  const idmapDir = join(process.cwd(), "scripts/migrate-legacy/_idmap");
  console.log("dept | 旧库现教室数 | dev已迁(idmap) | 状态");
  for (const d of depts) {
    const legacyN = legacyByDept.get(d) ?? 0;
    const suffix = d === 114 ? "" : `.d${d}`;
    const f = join(idmapDir, `06c_classrooms.dev${suffix}.json`);
    let devN = 0;
    if (existsSync(f)) { const m = JSON.parse(readFileSync(f, "utf8")); devN = Object.keys(m.classroom ?? {}).length; }
    const flag = legacyN === 0 && devN > 0 ? "⚠️ 旧库变空(dev迁过现0)" : legacyN === 0 ? "⚠️ 0教室" : "ok";
    console.log(`${d}  | ${String(legacyN).padStart(4)} | ${String(devN).padStart(4)} | ${flag}`);
  }
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
