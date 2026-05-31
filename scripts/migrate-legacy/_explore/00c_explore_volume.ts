/**
 * 00c_explore_volume - 各校区业务数据量（Phase 0 第三轮，只读）
 * 统计 trade_order / student_class_hour / marketing_leads / classes_info 按校区分布。
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });

const CAMPUS: Record<number, string> = {
  120: "东莞", 121: "南朗", 115: "中珠", 113: "斗门井岸", 114: "斗门珠峰",
  118: "体育中心", 119: "印象城旗舰", 117: "湾仔沙", 116: "吉大", 122: "武汉中南",
  123: "西安曲江", 126: "榆林高新", 124: "神木黄庄", 125: "神木新村", 127: "东莞星河城",
};

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  console.log("✅ 已连接\n");

  const groups: Array<[string, string, string]> = [
    ["trade_order 订单", "trade_order", "dept_id"],
    ["student_class_hour 课时", "student_class_hour", "dept_id"],
    ["marketing_leads 线索", "marketing_leads", "campus_id"],
    ["classes_info 班级", "classes_info", "dept_id"],
  ];
  for (const [label, table, col] of groups) {
    console.log(`\n===== ${label}（${table}.${col}）=====`);
    try {
      const [rows] = await conn.query<any[]>(
        `SELECT ${col} AS d, COUNT(*) AS n FROM ${table} WHERE deleted=0 GROUP BY ${col} ORDER BY n DESC LIMIT 20`
      );
      for (const r of rows) {
        if (!CAMPUS[r.d]) continue; // 只看真实运营校区
        console.log(`  dept=${String(r.d).padEnd(5)} ${String(CAMPUS[r.d]).padEnd(12)} ${r.n}`);
      }
    } catch (e: any) { console.log(`  (失败: ${e.message})`); }
  }
  await conn.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
