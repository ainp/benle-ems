/**
 * 00_explore - 旧库只读探查（Phase 0）
 *
 * 纯只读：连接测试 + 全表清单 + 行数 + 校区(system_dept) + 密码 hash 抽样。
 * 不连 PG、不写任何库。凭证从 .env.development.local 读。
 *
 * 跑法：npx tsx scripts/migrate-legacy/00_explore.ts
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";

// 显式加载本地 env（dotenv 默认只读 .env）
config({ path: ".env.development.local" });

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST,
    port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER,
    password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME,
    charset: "utf8mb4",
    connectTimeout: 15000,
  });
  console.log(`✅ 已连接旧库 ${process.env.LEGACY_DB_NAME}\n`);

  // 1. 全表清单 + 行数
  const [tables] = await conn.query<any[]>(
    `SELECT table_name AS t, table_rows AS r, table_comment AS c
     FROM information_schema.tables
     WHERE table_schema = ? ORDER BY table_name`,
    [process.env.LEGACY_DB_NAME]
  );
  console.log(`===== 全部 ${tables.length} 张表（table_rows 为估算值）=====`);
  for (const row of tables) {
    console.log(`  ${row.t.padEnd(40)} ~${row.r ?? 0}\t${row.c || ""}`);
  }

  // 2. 校区：system_dept
  console.log(`\n===== system_dept（部门/校区）=====`);
  try {
    const [depts] = await conn.query<any[]>(
      `SELECT id, name, parent_id, sort, status, leader_user_id, tenant_id
       FROM system_dept ORDER BY parent_id, sort`
    );
    for (const d of depts) {
      console.log(
        `  id=${d.id} parent=${d.parent_id} tenant=${d.tenant_id} status=${d.status} sort=${d.sort}  ${d.name}`
      );
    }
  } catch (e: any) {
    console.log(`  (system_dept 读取失败: ${e.message})`);
  }

  // 3. 租户：system_tenant（确认直营/加盟划分方式）
  console.log(`\n===== system_tenant（租户）=====`);
  try {
    const [tenants] = await conn.query<any[]>(`SELECT * FROM system_tenant`);
    for (const t of tenants) {
      console.log(`  id=${t.id} name=${t.name} status=${t.status}`);
    }
  } catch (e: any) {
    console.log(`  (无 system_tenant 表或读取失败: ${e.message})`);
  }

  // 4. 用户密码 hash 抽样（验证 BCrypt $2a$ 前缀，不泄露完整 hash）
  console.log(`\n===== system_users 密码 hash 抽样 =====`);
  try {
    const [users] = await conn.query<any[]>(
      `SELECT id, username, dept_id, LEFT(password, 7) AS pwd_prefix, status, tenant_id
       FROM system_users LIMIT 5`
    );
    for (const u of users) {
      console.log(
        `  id=${u.id} user=${u.username} dept=${u.dept_id} tenant=${u.tenant_id} pwd前缀=${u.pwd_prefix}…`
      );
    }
    const [[cnt]] = await conn.query<any[]>(
      `SELECT COUNT(*) AS n FROM system_users`
    );
    console.log(`  system_users 总数: ${cnt.n}`);
  } catch (e: any) {
    console.log(`  (system_users 读取失败: ${e.message})`);
  }

  await conn.end();
  console.log(`\n✅ 探查完成（只读，未写入任何库）`);
}

main().catch((e) => {
  console.error("❌ 探查失败:", e.message);
  process.exit(1);
});
