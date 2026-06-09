/** 07j - 回填 spu 命中旁证（只读） */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getLegacyConn } from "../lib/etl";

async function main() {
  const idmapFile = join(process.cwd(), "scripts/migrate-legacy/_idmap/06_products.dev.json");
  const spuMap = (JSON.parse(readFileSync(idmapFile, "utf8")).spu ?? {}) as Record<string, string>;
  console.log("06_products spuMap 总键数:", Object.keys(spuMap).length);

  const c = await getLegacyConn();
  const [rows] = await c.query<any[]>(`
    SELECT cs.course_id, COUNT(*) n, sp.season_tag, sp.status spu_status, sp.deleted spu_del, sp.name
    FROM classes_student cs JOIN classes_info ci ON ci.id=cs.classes_id
    LEFT JOIN product_spu sp ON sp.id=cs.course_id
    WHERE cs.deleted=0 AND ci.deleted=0 AND ci.dept_id=114
    GROUP BY cs.course_id ORDER BY n DESC`);
  await c.end();

  let hitSpu = 0, missSpu = 0, hitStu = 0, missStu = 0;
  const miss: string[] = [];
  for (const r of rows) {
    if (spuMap[String(r.course_id)]) { hitSpu++; hitStu += Number(r.n); }
    else {
      missSpu++; missStu += Number(r.n);
      const del = Buffer.isBuffer(r.spu_del) ? r.spu_del[0] : r.spu_del;
      if (miss.length < 10) miss.push(`spu=${r.course_id}(${r.season_tag} status=${r.spu_status} del=${del}) ${r.n}生 ${String(r.name).slice(0, 18)}`);
    }
  }
  console.log(`distinct course_id: ${rows.length} | 命中 spuMap: ${hitSpu} 未命中: ${missSpu}`);
  console.log(`对应班级学生数 命中: ${hitStu} 未命中: ${missStu}`);
  console.log("未命中 spu 样本:");
  miss.forEach((s) => console.log("  " + s));
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
