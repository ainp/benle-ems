/**
 * 00f_explore_jingan113 - 井岸 113 大直营校区只读探查（P6.1）
 *
 * 纯只读旧库（MySQL/芋道），零写操作。确认规模/产品引用/课时/价格档/学校命中，
 * 为 campus-config 登记 + minSchoolHits/priceTier 决策提供证据。
 *
 * 跑法：npx tsx scripts/migrate-legacy/_explore/00f_explore_jingan113.ts
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";

config({ path: ".env.development.local" });

const DEPT = 113;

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
  console.log(`✅ 已连接旧库 ${process.env.LEGACY_DB_NAME}（只读探查 dept=${DEPT}）\n`);

  // 1. 校区元信息
  const dept = await q(conn,
    `SELECT id, name, franchise, status, leader_user_id, parent_id
     FROM system_dept WHERE id = ?`, [DEPT]);
  console.log("===== 1. 校区元信息 system_dept =====");
  console.table(dept);
  const franchise = dept[0]?.franchise;
  console.log(`→ franchise=${franchise}（0=直营，须为 0 才符合「大直营」假设）\n`);

  // 2. 规模总览（★口径严格对齐正式迁移脚本，避免高估误导决策）
  console.log("===== 2. 规模总览（口径对齐 03_students / 05_orders）=====");
  // 待迁学生：对齐 03_students —— student_info 主表存在且 si.deleted=0，经 dept 关联（含 high_school）
  const deptSub = `SELECT student_id FROM student_student_dept WHERE dept_id=${DEPT} AND deleted=0`;
  const migStuSub = `SELECT si.id FROM student_info si WHERE si.id IN (${deptSub}) AND si.deleted=0`;
  const students = await q(conn,
    `SELECT COUNT(*) AS mig_students,
            SUM(CASE WHEN COALESCE(NULLIF(TRIM(sd.nursery_school),''),
                                   NULLIF(TRIM(sd.primary_school),''),
                                   NULLIF(TRIM(sd.middle_school),''),
                                   NULLIF(TRIM(sd.high_school),'')) IS NOT NULL THEN 1 ELSE 0 END) AS with_school_raw
     FROM student_info si
     LEFT JOIN student_detail sd ON sd.student_id = si.id AND sd.deleted = 0
     WHERE si.id IN (${deptSub}) AND si.deleted = 0`);
  console.table(students);
  console.log("  注：mig_students=03_students 待迁口径；with_school_raw=有学校脏名上限，");
  console.log("      ≠ 命中 SchoolDict 数（minSchoolHits 门禁真正判据，须跑 03b/dry-run 实测）\n");

  // 订单：对齐 05_orders —— deleted=0 AND tenant_id=1 AND dept_id（迁入前还会跳过无学生整单/虚拟项）
  const orders = await q(conn,
    `SELECT COUNT(*) AS src_orders,
            SUM(CASE WHEN status = 10 THEN 1 ELSE 0 END) AS paid,
            SUM(CASE WHEN status = 0  THEN 1 ELSE 0 END) AS unpaid
     FROM trade_order WHERE deleted = 0 AND tenant_id = 1 AND dept_id = ?`, [DEPT]);
  console.log("订单(trade_order, src=源量；迁入会跳过无学生整单):", orders);
  const items = await q(conn,
    `SELECT COUNT(*) AS src_items FROM trade_order_item ti
     JOIN trade_order o ON o.id = ti.order_id
     WHERE o.deleted = 0 AND o.tenant_id = 1 AND o.dept_id = ? AND ti.deleted = 0 AND ti.tenant_id = 1`, [DEPT]);
  console.log("订单项(src=源量；迁入会跳过定金/补差价虚拟项):", items);

  // 3. 课时账户（对齐 06m：tenant_id=1 AND deleted=0 AND student_id IN 待迁学生——按学生而非 dept_id）
  console.log("\n===== 3. 课时账户 student_class_hour（口径对齐 06m）=====");
  const ch = await q(conn,
    `SELECT COUNT(*) AS accounts,
            SUM(period_remains) AS remain_sum,
            COUNT(DISTINCT student_id) AS students,
            SUM(CASE WHEN order_item_id IS NOT NULL THEN 1 ELSE 0 END) AS with_item
     FROM student_class_hour
     WHERE tenant_id = 1 AND deleted = 0 AND student_id IN (${migStuSub})`);
  console.table(ch);

  // 4. 产品引用闭环：订单引用的 distinct SPU（同口径过滤）
  console.log("===== 4. 产品引用（distinct SPU，口径对齐 05_orders）=====");
  // 与 05_orders 完全一致：订单 deleted=0+tenant_id=1+dept_id；订单项 deleted=0+tenant_id=1
  const orderFilter = `o.deleted = 0 AND o.tenant_id = 1 AND o.dept_id = ${DEPT} AND ti.deleted = 0 AND ti.tenant_id = 1`;
  const spus = await q(conn,
    `SELECT COUNT(DISTINCT ti.spu_id) AS distinct_spu
     FROM trade_order_item ti JOIN trade_order o ON o.id = ti.order_id
     WHERE ${orderFilter}`).catch((e) => [{ err: e.message }]);
  console.table(spus);
  const spuList = await q(conn,
    `SELECT ti.spu_id, COUNT(*) AS cnt
     FROM trade_order_item ti JOIN trade_order o ON o.id = ti.order_id
     WHERE ${orderFilter}
     GROUP BY ti.spu_id ORDER BY cnt DESC LIMIT 40`).catch(() => []);
  console.log("Top SPU 引用（与珠峰/武汉对比是否同套全局目录）:");
  console.table(spuList);

  // 5. 价格档参考：抽样成交价（同口径过滤）
  console.log("===== 5. 价格档参考（成交价抽样，粗判 priceTier）=====");
  const prices = await q(conn,
    `SELECT ti.spu_id, ti.spu_name, ti.price, ti.pay_price, ti.count
     FROM trade_order_item ti JOIN trade_order o ON o.id = ti.order_id
     WHERE ${orderFilter} AND ti.pay_price > 100
     ORDER BY o.create_time DESC LIMIT 15`).catch((e) => [{ err: e.message }]);
  console.table(prices);

  // 6. 学校脏名形态抽样（对齐 03b 口径：student_detail WHERE student_id IN dept关联 AND deleted=0）
  console.log("===== 6. 学校脏名形态抽样（口径对齐 03b，命中 SchoolDict 预估用）=====");
  for (const col of ["nursery_school", "primary_school", "middle_school", "high_school"]) {
    const schools = await q(conn,
      `SELECT ${col} AS school, COUNT(*) AS c FROM student_detail
       WHERE student_id IN (${deptSub}) AND deleted = 0 AND ${col} IS NOT NULL AND TRIM(${col}) <> ''
       GROUP BY ${col} ORDER BY c DESC LIMIT 15`);
    console.log(`${col} 脏名 Top15（distinct≥${schools.length}）:`);
    console.table(schools);
  }

  await conn.end();
  console.log("\n✅ 只读探查完成，未做任何写操作。");
}

main().catch((e) => { console.error("探查失败:", e); process.exit(1); });
