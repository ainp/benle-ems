/**
 * 00s_verify_pending_depts - 只读核实待迁 8 个直营校区的 system_dept 关键字段
 *
 * 目的：登记 campus-config 前坐实 franchise（01 硬门禁）/ location（决定 Campus.city + config.city）/ name。
 * 范围：A 批珠海直营 117/115/119/116/118 + B 中山 121 南朗 + C 东莞 120/127。
 * 严格只读，零写入。
 *
 *   npx tsx scripts/migrate-legacy/_explore/00s_verify_pending_depts.ts
 */
import { getLegacyConn } from "../lib/etl";

async function main() {
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT id, name, franchise, location, address, leader_user_id, company_name, status, sort
     FROM system_dept
     WHERE id IN (117,115,119,116,118,121,120,127) AND deleted=0
     ORDER BY id`
  );
  await legacy.end();

  console.log(`\n待迁 8 直营校区 system_dept 核实（只读，命中 ${rows.length} 条）：\n`);
  console.log(
    "id".padEnd(5),
    "name".padEnd(14),
    "franchise".padEnd(10),
    "status".padEnd(7),
    "location".padEnd(16),
    "company_name"
  );
  console.log("-".repeat(90));
  for (const d of rows) {
    console.log(
      String(d.id).padEnd(5),
      String(d.name ?? "").padEnd(14),
      String(d.franchise).padEnd(10),
      String(d.status).padEnd(7),
      String(d.location ?? "").padEnd(16),
      String(d.company_name ?? "")
    );
  }
  console.log("\n判读要点：franchise 应全 =0（直营）；location 决定 Campus.city（121 南朗应为中山）。");
}

main().catch((e) => { console.error("探查失败:", e.message); process.exit(1); });
