/**
 * 02b_explore_user_scope - 斗门珠峰业务数据实际引用的用户集合（Phase 2，只读）
 * 揭示「真正服务斗门珠峰的员工」是谁、其 dept_id 是否=114（判定 dept 语义）、角色分布。
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });

const DEPT = 114;

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接\n");

  // classes_teacher 结构（怎么关联 user 与 class）
  console.log("===== DESCRIBE classes_teacher =====");
  const [ct] = await conn.query<any[]>(
    `SELECT column_name n, column_type t, column_comment c FROM information_schema.columns
     WHERE table_schema=? AND table_name='classes_teacher' ORDER BY ordinal_position`, [db]);
  for (const x of ct) console.log(`  ${String(x.n).padEnd(20)} ${String(x.t).padEnd(16)} ${x.c || ""}`);

  // 收集斗门珠峰业务引用的 user_id
  const q = async (label: string, sql: string) => {
    const [rows] = await conn.query<any[]>(sql, [DEPT]);
    const ids = rows.map((r) => r.uid).filter((x) => x != null);
    console.log(`\n  [${label}] distinct user = ${new Set(ids).size}`);
    return ids;
  };

  const all = new Set<number>();
  const add = (ids: number[]) => ids.forEach((i) => all.add(Number(i)));

  console.log("\n===== 斗门珠峰业务引用的用户 =====");
  add(await q("订单 seller_id (trade_order.dept_id=114)",
    `SELECT DISTINCT seller_id uid FROM trade_order WHERE dept_id=? AND deleted=0`));
  add(await q("线索 sales_user_id (marketing_leads.campus_id=114)",
    `SELECT DISTINCT sales_user_id uid FROM marketing_leads WHERE campus_id=? AND deleted=0`));
  add(await q("线索 class_teacher_id",
    `SELECT DISTINCT class_teacher_id uid FROM marketing_leads WHERE campus_id=? AND deleted=0`));
  add(await q("线索 telemarketing/marketer/receptionist",
    `SELECT DISTINCT telemarketing_user_id uid FROM marketing_leads WHERE campus_id=? AND deleted=0
     UNION SELECT DISTINCT marketer_user_id FROM marketing_leads WHERE campus_id=? AND deleted=0
     UNION SELECT DISTINCT receptionist_user_id FROM marketing_leads WHERE campus_id=? AND deleted=0`.replace(/\?/g, DEPT.toString())));
  add(await q("班级教师 (classes_info.dept_id=114)",
    `SELECT DISTINCT ct.user_id uid FROM classes_teacher ct
     JOIN classes_info ci ON ci.id=ct.classes_id WHERE ci.dept_id=? AND ct.deleted=0`));

  console.log(`\n===== 合计 distinct user = ${all.size} =====`);

  // 这些 user 的 dept_id 分布（判定 dept 语义）
  if (all.size > 0) {
    const ids = [...all].join(",");
    const [byDept] = await conn.query<any[]>(
      `SELECT u.dept_id d, d.name dn, COUNT(*) n FROM system_users u
       LEFT JOIN system_dept d ON d.id=u.dept_id
       WHERE u.id IN (${ids}) AND u.deleted=0 GROUP BY u.dept_id ORDER BY n DESC`);
    console.log("业务相关用户的 dept_id 分布：");
    for (const r of byDept) console.log(`  dept=${String(r.d).padEnd(5)} ${String(r.dn || "?").padEnd(16)} ${r.n}`);

    const [byRole] = await conn.query<any[]>(
      `SELECT r.code, r.name, COUNT(DISTINCT ur.user_id) n FROM system_user_role ur
       JOIN system_role r ON r.id=ur.role_id
       WHERE ur.user_id IN (${ids}) AND ur.deleted=0 GROUP BY r.id ORDER BY n DESC`);
    console.log("业务相关用户的角色分布：");
    for (const r of byRole) console.log(`  ${String(r.code).padEnd(14)} ${String(r.name).padEnd(12)} ${r.n}`);
  }

  await conn.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
