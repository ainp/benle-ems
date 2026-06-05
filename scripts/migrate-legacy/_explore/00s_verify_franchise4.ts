/** 只读核实加盟外省 4 校区（123西安/124神木黄庄/125神木新村/126榆林）system_dept 关键字段 */
import { getLegacyConn } from "../lib/etl";
async function main() {
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(
    `SELECT id, name, franchise, location, address, company_name, status, sort
     FROM system_dept WHERE id IN (123,124,125,126) AND deleted=0 ORDER BY id`
  );
  await legacy.end();
  console.log(`\n加盟外省 4 校区 system_dept 核实（只读，命中 ${rows.length}）：\n`);
  for (const d of rows) {
    console.log(`id=${d.id} | name=${d.name} | franchise=${d.franchise} | status=${d.status}`);
    console.log(`     location=${d.location ?? "(空)"} | company_name=${d.company_name ?? "(空)"} | address=${d.address ?? "(空)"}\n`);
  }
}
main().catch((e) => { console.error("探查失败:", e.message); process.exit(1); });
