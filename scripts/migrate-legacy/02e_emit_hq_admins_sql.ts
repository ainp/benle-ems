/**
 * 02e_emit_hq_admins_sql —— 总部(dept 100)缺失员工补迁：生成「dev/prod 通用幂等 SQL」
 *
 * ⚠️⚠️ 已被 02h_hq_staff.ts 取代（2026-06-14，lessons #301）：02h 把本工具逻辑 ETL 化为编排器一等阶段，
 *    由 migrate-all 主链后【自动收口】——第二轮从头重迁不再漏总部员工。**新迁移一律走 02h_hq_staff**。
 *    本文件保留作【应急 SQL 生成】兜底（脱离 Node/Prisma、纯 psql 灌库场景）；与 02h 口径一致（仅在职）。
 *
 * ⚠️ 定位：总部 dept 100 是 org 根(非校区)，装不进 campus-config / migrate-campus 的 `--dept=N` 模型。
 *    与 repair-deleted-sellers.ts / 07b_link_shared_staff_campus.ts 同类。曾于 2026-06-08 执行(dev+prod 各 7 人)。
 *
 * 背景：02_users 按校区(dept)增量迁移，dept 100「本乐戏剧」总部从不在范围；这些人又零业务引用
 *   (订单/班级/线索) → 没被任何已迁校区的业务并集捞进去 → 漏迁(如 李建芬Fun id=193)。
 *
 * 产物：只读旧库 → 生成 `_sql/02e_hq_admins.sql`（本脚本【零写库】；写库由 `psql.sh dev|prod` 显式执行）：
 *   · 角色按【旧库原角色】：旧库 super_admin → super_admin；否则 → campus_admin(总部管理员)
 *   · UserCampus 一律挂【全部 HQ 直营校区】(org.code='HQ' AND org.type='direct')
 *       - campus_admin：scope=campus，挂直营 = 跨直营可见、orgIds=[HQ] 故 RLS 屏蔽加盟
 *       - super_admin：scope=all 无视 campusIds，挂上无害(切换器对 super_admin 走 else 看全部)，为将来降级预留
 *   · 主校区 campusId = 斗门珠峰校区(可空字段，仅 UI 默认；可改)
 *   · 密码沿用旧库 bcrypt $2a$ 原样(与其它已迁用户一致)
 *
 * 幂等 + 自守卫：候选灌临时表 → `DELETE` 掉目标库已存在【任何】同名记录(含离职软删) → 剩下才是真缺失；
 *   三个 INSERT 全部 JOIN 临时表 → 绝不触碰存量账号、重跑零新增。所有新 id 在 SQL 内用 md5 生成(c+24hex,
 *   与已落库 link 行同形)、role/campus 按自然键(role.code / org.code+type / campus.name)解析
 *   → 同一份 SQL dev/prod 通用。
 *
 * ⚠️ 安全：生成的 .sql 内含 bcrypt 密码哈希【明文】→ 已 gitignore(`_sql/`)，用完即删、勿提交。
 *    prod 写库前已手工 pg_dump(users/user_roles/user_campuses 三表快照)。
 *
 *   npx tsx scripts/migrate-legacy/02e_emit_hq_admins_sql.ts
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

config({ path: ".env.development.local" });

const HQ_DEPT = 100;
const MAIN_CAMPUS_NAME = "斗门珠峰校区"; // 主校区(可空字段，仅 UI 默认值)
// 测试/占位账号：明确剔除(非真实员工)
const EXCLUDE_USERNAMES = new Set(["00000000000", "66666666666"]);

/** SQL 字符串字面量转义(单引号→两个单引号)。前提 standard_conforming_strings=on(PG 默认)，反斜杠为字面量。
 *  仅用于内部可信旧库文本，非对抗注入。 */
const lit = (v: string | null | undefined): string =>
  v == null ? "NULL" : `'${String(v).replace(/'/g, "''")}'`;

/** SQL 片段：生成 c+24hex 的不透明主键(与已落库 user_roles/user_campuses 行同形；seed 入随机+时钟+业务键去重) */
const genId = (seed: string): string =>
  `'c'||substr(md5(random()::text||clock_timestamp()::text||${seed}),1,24)`;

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
  console.log("✅ 已连接旧库(只读)\n");

  // 总部在职员工 + 密码哈希 + 旧库 super_admin 标记（单次查询，password 一并取出）
  const [rows] = await conn.query<any[]>(`
    SELECT su.id, su.username, su.password, su.nickname, su.mobile, su.email, su.avatar,
      EXISTS(
        SELECT 1 FROM system_user_role ur JOIN system_role sr ON sr.id=ur.role_id
        WHERE ur.user_id=su.id AND ur.deleted=0 AND sr.deleted=0 AND sr.code='super_admin'
      ) AS is_super
    FROM system_users su
    WHERE su.dept_id=${HQ_DEPT} AND su.tenant_id=1 AND su.status=0 AND (su.deleted+0)=0
    ORDER BY su.id`);
  await conn.end();

  const candidates = rows.filter((r) => !EXCLUDE_USERNAMES.has(String(r.username)));
  console.log(`总部在职(剔除测试号)候选 ${candidates.length} 人：`);
  for (const r of candidates) {
    console.log(`  - ${r.nickname}(${r.username}) → ${Number(r.is_super) === 1 ? "super_admin" : "campus_admin(总部管理员)"}`);
  }

  // 生成幂等自守卫 SQL —— 临时表只装业务字段(不预生成 user_id)；user_id 在 INSERT users 时由 SQL 生成，
  //   user_roles/user_campuses 再按 username JOIN 回 users 取真实 id（DELETE 已保证同名唯一，JOIN 无歧义）。
  const L: string[] = [];
  L.push("-- 02e 补迁总部(dept 100)缺失员工 —— 幂等 + 自守卫，dev/prod 通用（由 02e_emit_hq_admins_sql.ts 生成）");
  L.push("-- 生成时间(本地)：" + new Date().toISOString());
  L.push("-- 角色按旧库原角色：super_admin 还原 super_admin，其余 campus_admin(总部管理员)；UserCampus 挂全部 HQ 直营校区");
  L.push("-- 安全：先 DELETE 掉目标库已存在(含离职)的 username → 只对【真缺失】建账号/挂角色/挂校区，存量账号零触碰。");
  L.push("-- ⚠️ 本文件含 bcrypt 密码哈希明文，已 gitignore，用完即删勿提交。");
  L.push("BEGIN;");
  L.push("");
  // 前置守卫：HQ 直营校区与目标角色必须存在(防空集静默漏挂)
  L.push("DO $$");
  L.push("DECLARE n_campus int; n_role int;");
  L.push("BEGIN");
  L.push(`  SELECT count(*) INTO n_campus FROM campuses c JOIN organizations o ON o.id=c."organizationId"`);
  L.push(`    WHERE o.code='HQ' AND o.type='direct' AND c."deletedAt" IS NULL;`);
  L.push("  IF n_campus = 0 THEN RAISE EXCEPTION '未找到任何 HQ 直营校区，终止(防漏挂 UserCampus)'; END IF;");
  L.push("  SELECT count(*) INTO n_role FROM roles WHERE code IN ('super_admin','campus_admin');");
  L.push("  IF n_role < 2 THEN RAISE EXCEPTION '缺 super_admin/campus_admin 角色，终止'; END IF;");
  L.push(`  RAISE NOTICE '✓ HQ 直营校区 % 个，角色齐备', n_campus;`);
  L.push("END $$;");
  L.push("");
  // 临时表：候选业务字段
  L.push("CREATE TEMP TABLE _hq_new (");
  L.push("  username text, pwd text, nickname text, avatar text, email text, mobile text, role_code text");
  L.push(") ON COMMIT DROP;");
  for (const r of candidates) {
    const username = String(r.username);
    const hash = r.password ? String(r.password) : null;
    if (!hash) throw new Error(`旧库缺密码哈希：${username}`);
    const roleCode = Number(r.is_super) === 1 ? "super_admin" : "campus_admin";
    L.push(
      `INSERT INTO _hq_new VALUES (${lit(username)}, ${lit(hash)}, ${lit(String(r.nickname || username))}, ` +
        `${lit(r.avatar ? String(r.avatar) : null)}, ${lit(r.email ? String(r.email) : null)}, ` +
        `${lit(r.mobile ? String(r.mobile) : null)}, ${lit(roleCode)});`,
    );
  }
  L.push("");
  // 自守卫核心：剔除目标库已存在【任何】同名记录(含离职 deletedAt 非 null) → 只剩真缺失。
  // ⚠️ 必须含离职记录：username 唯一是 partial(WHERE deletedAt IS NULL)，只排在职会对「已离职同名员工」
  //    再建一条在职记录 → 同名一离职一在职的重复(赖逸阳踩过)。离职员工是否复职是独立人事决策，不在补迁范围。
  L.push("-- 自守卫核心：剔除目标库已存在【任何】同名记录(含离职) → 只剩真缺失(防离职同名重复)");
  L.push(`DELETE FROM _hq_new WHERE username IN (SELECT username FROM users);`);
  L.push(`DO $$ DECLARE n int; BEGIN SELECT count(*) INTO n FROM _hq_new; RAISE NOTICE '→ 真缺失待建 % 人', n; END $$;`);
  L.push("");
  // 建账号(user_id 由 SQL 生成；主校区=斗门珠峰，可空字段仅默认值)
  L.push(`INSERT INTO users (id, username, "passwordHash", nickname, avatar, email, mobile, "campusId", status, "credentialVersion", "mustChangePassword", "createdAt", "updatedAt")`);
  L.push(`SELECT ${genId("n.username")}, n.username, n.pwd, n.nickname, n.avatar, n.email, n.mobile,`);
  L.push(`  (SELECT id FROM campuses WHERE name=${lit(MAIN_CAMPUS_NAME)} AND "deletedAt" IS NULL LIMIT 1), 1, 0, false, now(), now()`);
  L.push(`FROM _hq_new n;`);
  L.push("");
  // 挂角色(按 username JOIN 回刚建的 users；role 按 code 自然键)
  L.push(`INSERT INTO user_roles (id, "userId", "roleId", "createdAt")`);
  L.push(`SELECT ${genId("u.id")}, u.id, r.id, now()`);
  L.push(`FROM _hq_new n JOIN users u ON u.username=n.username AND u."deletedAt" IS NULL`);
  L.push(`JOIN roles r ON r.code=n.role_code;`);
  L.push("");
  // 挂全部 HQ 直营校区(逐校区一行)
  L.push(`INSERT INTO user_campuses (id, "userId", "campusId", "createdAt")`);
  L.push(`SELECT ${genId("u.id||c.id")}, u.id, c.id, now()`);
  L.push(`FROM _hq_new n JOIN users u ON u.username=n.username AND u."deletedAt" IS NULL`);
  L.push(`CROSS JOIN campuses c JOIN organizations o ON o.id=c."organizationId"`);
  L.push(`WHERE o.code='HQ' AND o.type='direct' AND c."deletedAt" IS NULL;`);
  L.push("");
  L.push("COMMIT;");
  L.push("");

  const outFile = join(__dirname, "_sql", "02e_hq_admins.sql");
  writeFileSync(outFile, L.join("\n"), "utf8");
  console.log(`\n✅ 已生成幂等 SQL：${outFile}`);
  console.log(`   应用：scripts/migrate-legacy/lib/psql.sh dev  ${outFile}`);
  console.log(`        scripts/migrate-legacy/lib/psql.sh prod ${outFile}`);
  console.log(`   ⚠️ 该 .sql 含密码哈希明文，用完即删勿提交。`);
}

main().catch((e) => { console.error("❌ 失败:", e); process.exit(1); });
