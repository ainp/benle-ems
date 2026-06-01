/**
 * 00o_explore_member - 家长会员账号 member_user 只读探查（memberUser 迁移规划用）
 *
 * 纯只读旧库（MySQL/芋道），零写操作。目标：
 *  1. 确认家长账号表名/结构（推测 member_user）+ 学生关联键（student_info.user_id）
 *  2. 已迁三校区（114 珠峰 / 122 武汉 / 113 井岸）学生的 user_id 关联形态：
 *     - 有 member / 无 member 的学生数
 *     - distinct member 数（一家长多娃 → 一对多）
 *     - 一个 member 关联几个学生的分布
 *  3. member_user 可迁字段填充率（mobile/nickname/avatar/openid/...）
 *  4. 跨校区共享 member 数（一个家长账号在多个已迁校区都有娃 → 全局表无 RLS 的依据）
 *
 * 跑法：npx tsx scripts/migrate-legacy/_explore/00o_explore_member.ts
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";

config({ path: ".env.development.local" });

// 已迁三校区（与 campus-config 已登记一致）
const MIGRATED_DEPTS = [114, 122, 113];

async function q<T = any>(conn: mysql.Connection, sql: string, params: any[] = []): Promise<T[]> {
  const [rows] = await conn.query<any[]>(sql, params);
  return rows as T[];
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
  console.log(`✅ 已连接旧库 ${process.env.LEGACY_DB_NAME}（只读探查 member 家长账号）\n`);

  // ---- 1. 找家长账号表 ----
  console.log("===== 1. member 相关表 =====");
  const tbls = await q(conn, `SHOW TABLES LIKE '%member%'`);
  console.table(tbls);

  // 推断主表名（优先 member_user）
  const tblVals = tbls.map((r) => Object.values(r)[0] as string);
  const memberTbl = tblVals.includes("member_user") ? "member_user" : tblVals[0];
  if (!memberTbl) { console.log("⚠️ 未找到 member 表，终止"); await conn.end(); return; }
  console.log(`→ 采用家长账号主表：${memberTbl}\n`);

  // ---- 2. 表结构 ----
  console.log(`===== 2. ${memberTbl} 结构 =====`);
  const cols = await q(conn, `DESC ${memberTbl}`);
  console.table(cols.map((c) => ({ Field: c.Field, Type: c.Type, Null: c.Null, Key: c.Key, Default: c.Default })));
  const colNames = new Set(cols.map((c) => String(c.Field)));

  // ---- 3. 全库 member 总量 + 字段填充率 ----
  console.log(`\n===== 3. ${memberTbl} 全库总量 + 关键字段填充率 =====`);
  const fill = (col: string) => colNames.has(col)
    ? `SUM(CASE WHEN ${col} IS NOT NULL AND TRIM(${col})<>'' THEN 1 ELSE 0 END) AS has_${col}` : `0 AS has_${col}`;
  const candidates = ["mobile", "nickname", "name", "avatar", "email", "sex", "birthday",
    "mp_openid", "openid", "mini_openid", "wechat_openid", "unionid", "area_id", "status"];
  const present = candidates.filter((c) => colNames.has(c));
  const total = await q(conn,
    `SELECT COUNT(*) AS total,
            ${present.map(fill).join(",\n            ")}
     FROM ${memberTbl} WHERE deleted = 0`);
  console.table(total);
  console.log(`  存在字段：${present.join(", ")}`);
  console.log(`  缺失候选：${candidates.filter((c) => !colNames.has(c)).join(", ") || "（无）"}\n`);

  // ---- 4. 学生→家长关联（student_info.user_id）三校区形态 ----
  console.log("===== 4. 已迁三校区学生 → 家长关联形态（student_info.user_id）=====");
  const deptIn = MIGRATED_DEPTS.join(",");
  const deptSub = `SELECT student_id FROM student_student_dept WHERE dept_id IN (${deptIn}) AND deleted=0`;
  const migStuSub = `SELECT si.id FROM student_info si WHERE si.id IN (${deptSub}) AND si.deleted=0`;
  const assoc = await q(conn,
    `SELECT COUNT(*) AS mig_students,
            SUM(CASE WHEN user_id IS NULL OR user_id=0 THEN 1 ELSE 0 END) AS no_member,
            SUM(CASE WHEN user_id IS NOT NULL AND user_id<>0 THEN 1 ELSE 0 END) AS has_member,
            COUNT(DISTINCT CASE WHEN user_id IS NOT NULL AND user_id<>0 THEN user_id END) AS distinct_member
     FROM student_info WHERE id IN (${migStuSub})`);
  console.table(assoc);
  console.log("  → has_member 学生需回填 memberUserId；distinct_member = 待建 MemberUser 数（去重后）\n");

  // 逐校区拆分
  console.log("  逐校区拆分：");
  for (const d of MIGRATED_DEPTS) {
    const sub = `SELECT student_id FROM student_student_dept WHERE dept_id=${d} AND deleted=0`;
    const mig = `SELECT si.id FROM student_info si WHERE si.id IN (${sub}) AND si.deleted=0`;
    const r = await q(conn,
      `SELECT COUNT(*) AS mig_stu,
              SUM(CASE WHEN user_id IS NOT NULL AND user_id<>0 THEN 1 ELSE 0 END) AS has_member,
              COUNT(DISTINCT CASE WHEN user_id IS NOT NULL AND user_id<>0 THEN user_id END) AS distinct_member
       FROM student_info WHERE id IN (${mig})`);
    console.log(`   dept ${d}: 学生 ${r[0].mig_stu} / 有家长 ${r[0].has_member} / distinct家长 ${r[0].distinct_member}`);
  }

  // ---- 5. 一对多分布：一个家长账号关联几个已迁学生 ----
  console.log("\n===== 5. 一家长多娃分布（已迁三校区范围内）=====");
  const fanout = await q(conn,
    `SELECT cnt AS kids_per_member, COUNT(*) AS member_cnt FROM (
       SELECT user_id, COUNT(*) AS cnt
       FROM student_info WHERE id IN (${migStuSub}) AND user_id IS NOT NULL AND user_id<>0
       GROUP BY user_id
     ) t GROUP BY cnt ORDER BY cnt`);
  console.table(fanout);

  // ---- 6. 跨校区共享家长：一个 member 在多个已迁校区都有娃 ----
  console.log("===== 6. 跨校区共享家长（一账号跨多个已迁校区有娃）=====");
  const crossCampus = await q(conn,
    `SELECT campus_cnt, COUNT(*) AS member_cnt FROM (
       SELECT si.user_id, COUNT(DISTINCT ssd.dept_id) AS campus_cnt
       FROM student_info si
       JOIN student_student_dept ssd ON ssd.student_id = si.id AND ssd.deleted=0 AND ssd.dept_id IN (${deptIn})
       WHERE si.deleted=0 AND si.user_id IS NOT NULL AND si.user_id<>0
       GROUP BY si.user_id
     ) t GROUP BY campus_cnt ORDER BY campus_cnt`);
  console.table(crossCampus);
  console.log("  campus_cnt>1 = 同一家长账号在多个已迁校区有娃 → 印证 MemberUser 必须是全局表（无 RLS）\n");

  // ---- 7. member 与 system_users 的关系（家长 vs 员工是否同表/撞键）----
  console.log("===== 7. member_user vs system_users mobile 交叉（员工兼家长？）=====");
  if (colNames.has("mobile")) {
    const crossStaff = await q(conn,
      `SELECT COUNT(*) AS member_mobile_in_staff
       FROM ${memberTbl} m
       WHERE m.deleted=0 AND m.mobile IS NOT NULL AND TRIM(m.mobile)<>''
         AND EXISTS (SELECT 1 FROM system_users u WHERE u.mobile=m.mobile AND u.deleted=0)`);
    console.table(crossStaff);
    console.log("  → 家长手机号撞员工手机号数（员工兼家长场景，新库允许，仅观测）\n");
  }

  await conn.end();
  console.log("✅ 只读探查完成，未做任何写操作。");
}

main().catch((e) => { console.error("探查失败:", e); process.exit(1); });
