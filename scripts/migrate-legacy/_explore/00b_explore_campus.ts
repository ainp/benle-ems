/**
 * 00b_explore_campus - 旧库只读探查（Phase 0 第二轮）
 *
 * 目标：搞清「业务数据如何归属校区」+「各校区数据量」，为「先迁哪个直营校区」提供依据。
 * 纯只读：DESCRIBE 关键表 + 按 dept 统计。不连 PG、不写任何库。
 *
 * 跑法：npx tsx scripts/migrate-legacy/00b_explore_campus.ts
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";

config({ path: ".env.development.local" });

// 校区 id → 名称（来自 00_explore，parent=100 且 tenant=1 的真实运营校区）
const CAMPUS: Record<number, string> = {
  120: "东莞校区", 121: "南朗校区", 115: "中珠校区", 113: "斗门井岸校区",
  114: "斗门珠峰校区", 118: "体育中心校区", 119: "印象城旗舰校区", 117: "湾仔沙校区",
  116: "吉大校区", 122: "武汉中南校区", 123: "西安曲江校区", 126: "榆林高新校区",
  124: "神木黄庄校区", 125: "神木新村校区", 127: "东莞星河城校区",
  112: "内测测试(停用)", 102: "测试-吉大新华", 101: "测试-斗门",
};

// 需要 DESCRIBE 的关键业务表
const DESCRIBE_TABLES = [
  "student_info", "student_detail", "student_student_dept", "student_class_hour",
  "student_class_hour_adjust", "trade_order", "trade_order_item", "trade_order_agreement",
  "marketing_leads", "classes_info", "classes_student", "system_users",
  "product_spu", "product_sku",
];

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
  const db = process.env.LEGACY_DB_NAME;

  // 1. 关键表字段结构
  for (const t of DESCRIBE_TABLES) {
    console.log(`\n===== DESCRIBE ${t} =====`);
    try {
      const [cols] = await conn.query<any[]>(
        `SELECT column_name AS n, column_type AS ty, is_nullable AS nul, column_comment AS c
         FROM information_schema.columns
         WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`,
        [db, t]
      );
      for (const col of cols) {
        console.log(`  ${String(col.n).padEnd(28)} ${String(col.ty).padEnd(20)} ${col.nul === "YES" ? "NULL" : "    "}  ${col.c || ""}`);
      }
    } catch (e: any) {
      console.log(`  (读取失败: ${e.message})`);
    }
  }

  // 2. 按校区统计学生数（student_student_dept）
  console.log(`\n\n===== 各校区学生数（student_student_dept GROUP BY dept_id）=====`);
  try {
    const [rows] = await conn.query<any[]>(
      `SELECT dept_id AS d, COUNT(*) AS n FROM student_student_dept
       WHERE deleted=0 GROUP BY dept_id ORDER BY n DESC`
    );
    for (const r of rows) {
      console.log(`  dept=${String(r.d).padEnd(5)} ${String(CAMPUS[r.d] || "?").padEnd(16)} 学生 ${r.n}`);
    }
  } catch (e: any) {
    console.log(`  (失败: ${e.message})`);
  }

  await conn.end();
  console.log(`\n✅ 探查完成（只读）`);
}

main().catch((e) => {
  console.error("❌ 探查失败:", e.message);
  process.exit(1);
});
