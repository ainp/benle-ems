/** 07b_explore_settings - 前置设置在旧库的对应探查（Phase 5 配套，只读） */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });

async function main() {
  const c = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接旧库（只读）:", db);

  // 1. 找优惠/促销/教室/续费相关表
  console.log("\n===== 相关表名扫描 =====");
  const [tabs] = await c.query<any[]>(
    `SELECT table_name n, table_comment cc FROM information_schema.tables
     WHERE table_schema=? AND (
       table_name LIKE '%discount%' OR table_name LIKE '%promotion%' OR table_name LIKE '%coupon%'
       OR table_name LIKE '%room%' OR table_name LIKE '%classroom%' OR table_name LIKE '%renew%'
       OR table_name LIKE '%activity%' OR table_name LIKE '%reward%' OR table_name LIKE '%marketing%'
       OR table_name LIKE 'classes_%')
     ORDER BY table_name`, [db]);
  for (const t of tabs) console.log(`  ${String(t.n).padEnd(34)} ${t.cc || ""}`);

  // 2. 订单项优惠构成分布（哪些优惠列真被用了）
  console.log("\n===== trade_order_item 优惠列非零计数（哪些优惠真用了）=====");
  const cols = ["discount_price","combination_discount_price","concession_discount_price","code_discount_price","adjust_discount_price","wallet_discount_price","material_discount_price","coupon_price","vip_price","activity_price"];
  for (const col of cols) {
    try {
      const [[r]] = await c.query<any[]>(
        `SELECT COUNT(*) n, SUM(${col}) s, MAX(${col}) mx FROM trade_order_item WHERE deleted=0 AND tenant_id=1 AND ${col}>0`);
      console.log(`  ${col.padEnd(28)} 非零单数=${String(r.n).padEnd(7)} 合计分=${r.s ?? 0}  最大=${r.mx ?? 0}`);
    } catch (e: any) { console.log(`  ${col.padEnd(28)} ⚠️ ${e.message}`); }
  }

  await c.end();
  console.log("\n✅ 07b 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
