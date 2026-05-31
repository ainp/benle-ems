/**
 * 02_explore_users - 旧库用户/角色体系探查（Phase 2，只读）
 * 摸清 system_users / system_role / system_user_role 结构 + 斗门珠峰(114)用户 + 角色映射依据。
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });

const DEPT = 114; // 斗门珠峰

async function desc(conn: mysql.Connection, db: string, table: string) {
  console.log(`\n===== DESCRIBE ${table} =====`);
  const [cols] = await conn.query<any[]>(
    `SELECT column_name n, column_type t, column_comment c FROM information_schema.columns
     WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`, [db, table]);
  for (const x of cols) console.log(`  ${String(x.n).padEnd(22)} ${String(x.t).padEnd(18)} ${x.c || ""}`);
}

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接\n");

  await desc(conn, db, "system_users");
  await desc(conn, db, "system_role");
  await desc(conn, db, "system_user_role");

  // 用户按 dept 分布（tenant=1 真实租户）
  console.log(`\n===== system_users 按 dept_id 分布（tenant=1, deleted=0）=====`);
  const [dist] = await conn.query<any[]>(
    `SELECT u.dept_id d, d.name dn, COUNT(*) n FROM system_users u
     LEFT JOIN system_dept d ON d.id=u.dept_id
     WHERE u.tenant_id=1 AND u.deleted=0 GROUP BY u.dept_id ORDER BY n DESC`);
  for (const r of dist) console.log(`  dept=${String(r.d).padEnd(5)} ${String(r.dn || "?").padEnd(16)} 用户 ${r.n}`);

  // 全部角色清单（确定旧→新 code 映射依据）
  console.log(`\n===== system_role 全部角色（tenant=1）=====`);
  const [roles] = await conn.query<any[]>(
    `SELECT id, name, code, sort, status, data_scope FROM system_role WHERE tenant_id=1 ORDER BY sort`);
  for (const r of roles) console.log(`  id=${String(r.id).padEnd(4)} code=${String(r.code).padEnd(22)} data_scope=${r.data_scope}  ${r.name}`);

  // 斗门珠峰用户清单 + 其角色
  console.log(`\n===== dept=${DEPT} 用户清单（含角色）=====`);
  const [users] = await conn.query<any[]>(
    `SELECT u.id, u.username, u.nickname, u.status,
            GROUP_CONCAT(r.code) codes
     FROM system_users u
     LEFT JOIN system_user_role ur ON ur.user_id=u.id
     LEFT JOIN system_role r ON r.id=ur.role_id
     WHERE u.dept_id=? AND u.tenant_id=1 AND u.deleted=0
     GROUP BY u.id ORDER BY u.id`, [DEPT]);
  console.log(`  共 ${users.length} 人`);
  for (const u of users) console.log(`  id=${String(u.id).padEnd(5)} status=${u.status} ${String(u.nickname || "").padEnd(10)} [${u.codes || "无角色"}]  (${u.username})`);

  await conn.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
