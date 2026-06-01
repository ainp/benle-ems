/**
 * 00p_explore_user_conflict - 113 共享员工 username 冲突名单只读还原（运营决策输入）
 *
 * 纯只读旧库。复刻 02_users 的 idSet 反推逻辑，对 113/114/122 三校区各算"业务引用用户集合"，
 * 取 113 idSet 中 username 也出现在 (114 ∪ 122) idSet 的 user —— 即 02_users 跑 113 时
 * 因 username 已被珠峰/武汉迁移占用而"跳过保护"未建、从而未挂 113 UserCampus 的共享员工。
 *
 * 输出：每个冲突员工的 旧id / username / nickname / 本属dept / 在113扮演角色，供运营决策是否补 113 UserCampus。
 *
 * 跑法：npx tsx scripts/migrate-legacy/_explore/00p_explore_user_conflict.ts
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";

config({ path: ".env.development.local" });

const DEPTS = [113, 114, 122];

async function q<T = any>(conn: mysql.Connection, sql: string): Promise<T[]> {
  const [rows] = await conn.query<any[]>(sql);
  return rows as T[];
}

/** 复刻 02_users idSet：dept用户 ∪ teacher ∪ sales ∪ receptionist ∪ leader */
async function buildIdSet(conn: mysql.Connection, dept: number): Promise<Set<number>> {
  const ids = new Set<number>();
  const push = (rows: any[]) => rows.forEach((r) => { const v = Number(r.uid); if (v) ids.add(v); });

  push(await q(conn, `SELECT id uid FROM system_users WHERE dept_id=${dept} AND tenant_id=1 AND deleted=0`));
  push(await q(conn, `SELECT DISTINCT ct.user_id uid FROM classes_teacher ct
     JOIN classes_info ci ON ci.id=ct.classes_id WHERE ci.dept_id=${dept} AND ct.deleted=0`));
  push(await q(conn, `SELECT DISTINCT seller_id uid FROM trade_order WHERE dept_id=${dept} AND deleted=0
     UNION SELECT DISTINCT sales_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
     UNION SELECT DISTINCT sales_sub_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
     UNION SELECT DISTINCT telemarketing_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
     UNION SELECT DISTINCT marketer_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0`));
  push(await q(conn, `SELECT DISTINCT receptionist_user_id uid FROM marketing_leads WHERE campus_id=${dept} AND deleted=0`));
  const [d] = await q(conn, `SELECT leader_user_id uid FROM system_dept WHERE id=${dept}`);
  if (d?.uid) ids.add(Number(d.uid));
  return ids;
}

/** 113 内角色反推（与 02_users reverseRoles 一致的来源） */
async function rolesIn113(conn: mysql.Connection, uid: number): Promise<string[]> {
  const codes: string[] = [];
  const has = async (sql: string) => (await q(conn, sql))[0]?.n > 0;
  if (await has(`SELECT COUNT(*) n FROM classes_teacher ct JOIN classes_info ci ON ci.id=ct.classes_id WHERE ci.dept_id=113 AND ct.deleted=0 AND ct.user_id=${uid}`)) codes.push("teacher");
  if (await has(`SELECT COUNT(*) n FROM (
      SELECT seller_id u FROM trade_order WHERE dept_id=113 AND deleted=0
      UNION SELECT sales_user_id FROM marketing_leads WHERE campus_id=113 AND deleted=0
      UNION SELECT sales_sub_user_id FROM marketing_leads WHERE campus_id=113 AND deleted=0
      UNION SELECT telemarketing_user_id FROM marketing_leads WHERE campus_id=113 AND deleted=0
      UNION SELECT marketer_user_id FROM marketing_leads WHERE campus_id=113 AND deleted=0) t WHERE u=${uid}`)) codes.push("sales");
  if (await has(`SELECT COUNT(*) n FROM marketing_leads WHERE campus_id=113 AND deleted=0 AND receptionist_user_id=${uid}`)) codes.push("receptionist");
  return codes;
}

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
  console.log(`✅ 已连接旧库（只读还原 113 username 冲突名单）\n`);

  const set113 = await buildIdSet(conn, 113);
  const set114 = await buildIdSet(conn, 114);
  const set122 = await buildIdSet(conn, 122);
  console.log(`113 idSet=${set113.size} / 114 idSet=${set114.size} / 122 idSet=${set122.size}`);

  // 取三校区 user 详情
  const allIds = [...new Set([...set113, ...set114, ...set122])].join(",");
  const users = await q(conn, `SELECT id, username, nickname, dept_id FROM system_users WHERE id IN (${allIds}) AND deleted=0`);
  const byId = new Map(users.map((u) => [Number(u.id), u]));

  // 114∪122 占用的 username
  const occupied = new Map<string, number[]>(); // username → [旧id...]
  for (const id of [...set114, ...set122]) {
    const u = byId.get(id); if (!u) continue;
    const arr = occupied.get(u.username) ?? []; arr.push(id); occupied.set(u.username, arr);
  }

  // 真正的冲突：113 用独立 idmap(.d113)，首跑时 idmap 全空 → 每个 user 走 findFirst({username}) 查新库。
  // 凡 username 已被新库账号占用者即"跳过保护"未建、未挂 113 UserCampus。
  // 新库已存在的 username 来源 = 114/122 迁移建的（同旧id 跨校区共享员工）∪ seed（admin 等）。
  console.log(`\n===== 113 共享员工 username 冲突名单（02_users 跳过、账号已存在但未挂 113 UserCampus）=====`);
  const conflicts: any[] = [];
  for (const id of set113) {
    const u = byId.get(id); if (!u) continue;
    const sharedWith = (set114.has(id) ? "114珠峰" : "") + (set122.has(id) ? (set114.has(id) ? "+122武汉" : "122武汉") : "");
    if (!sharedWith) continue; // 仅 113 本校区 user → 首跑会新建、不冲突
    const roles = await rolesIn113(conn, id);
    conflicts.push({
      旧id: id, username: u.username, nickname: u.nickname,
      本属dept: u.dept_id, 已迁于: sharedWith, 在113角色: roles.join("/") || "(仅业务引用)",
    });
  }
  console.table(conflicts);
  console.log(`→ 跨校区共享员工 ${conflicts.length} 个 + seed admin 1 个 = ${conflicts.length + 1}（对照 plan「18 个」）`);
  console.log(`  这些账号在新库**已存在**（珠峰/武汉迁移建的），运营决策＝是否补「斗门井岸 UserCampus」让其可见/操作 113 数据。`);

  await conn.end();
  console.log("\n✅ 只读还原完成，未做任何写操作。");
}

main().catch((e) => { console.error("失败:", e); process.exit(1); });
