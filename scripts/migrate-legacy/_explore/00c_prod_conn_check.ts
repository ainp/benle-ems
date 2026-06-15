/**
 * 只读：经隧道测 PROD_DIRECT_URL 连通 + 二次核实 prod seed 态
 *   set -a; . scripts/migrate-legacy/.prod-tunnel.env; set +a
 *   npx tsx scripts/migrate-legacy/_explore/00c_prod_conn_check.ts
 */
import { PrismaClient } from "@prisma/client";

async function main() {
  const url = process.env.PROD_DIRECT_URL;
  if (!url) { console.error("缺 PROD_DIRECT_URL（先 source .prod-tunnel.env）"); process.exit(1); }
  const p = new PrismaClient({ datasourceUrl: url });
  try {
    const r: any[] = await p.$queryRawUnsafe(
      `SELECT (SELECT count(*) FROM students) students, (SELECT count(*) FROM campuses) campuses,
              (SELECT count(*) FROM organizations) orgs, (SELECT count(*) FROM users) users,
              (SELECT count(*) FROM school_dicts) school_dicts`);
    const row = r[0];
    console.log("TUNNEL_OK", JSON.stringify(row, (_k, v) => (typeof v === "bigint" ? Number(v) : v)));
    const clean = Number(row.students) === 0 && Number(row.campuses) === 0 && Number(row.orgs) === 1;
    console.log(clean ? "✅ prod 干净 seed 态（隧道连库正确）" : "⚠️ prod 非干净 seed 态——停止，核对隧道/库");
    process.exit(clean ? 0 : 2);
  } finally {
    await p.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 连通失败:", e.message); process.exit(1); });
