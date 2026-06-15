/**
 * 只读：旧库关键表当前总数（判断镜像更新是否完成/稳定）
 *   npx tsx scripts/migrate-legacy/_explore/00e_legacy_snapshot.ts
 */
import { getLegacyConn } from "../lib/etl";

async function main() {
  const c = await getLegacyConn();
  const q = async (sql: string) => { const [r] = await c.query<any[]>(sql); return Number(r[0].n); };
  const classroom = await q("SELECT COUNT(*) n FROM classes_classroom_info WHERE deleted=0");
  const student = await q("SELECT COUNT(*) n FROM student_info WHERE deleted=0");
  const order = await q("SELECT COUNT(*) n FROM trade_order WHERE deleted=0");
  const cls = await q("SELECT COUNT(*) n FROM classes_info WHERE deleted=0");
  const att = await q("SELECT COUNT(*) n FROM classes_attendance WHERE deleted=0");
  const users = await q("SELECT COUNT(*) n FROM system_users WHERE tenant_id=1");
  await c.end();
  console.log("旧库当前快照(deleted=0):");
  console.log(`  教室 classes_classroom_info = ${classroom}   ${classroom === 0 ? "⚠️ 空（镜像同步未完成）" : ""}`);
  console.log(`  学生 student_info          = ${student}`);
  console.log(`  订单 trade_order           = ${order}`);
  console.log(`  班级 classes_info          = ${cls}`);
  console.log(`  考勤 classes_attendance    = ${att}`);
  console.log(`  员工 system_users(t1)      = ${users}`);
  console.log("\ndev 几天前迁入参考: 学生≈23507 订单≈21469 班级≈1873 考勤≈378217 教室≈126");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
