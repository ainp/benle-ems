import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import mysql from "mysql2/promise";
const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const [cols] = await legacy.query("SHOW COLUMNS FROM trade_order_item");
console.log("=== trade_order_item 全部列 ===");
for (const c of cols) console.log(`  ${c.Field}  ${c.Type}  ${c.Comment ?? ""}`);

// 林煜俊两单的全字段裸数据，看哪个列直接=80
console.log("\n=== 林煜俊 ITEM 38402(秋季 40×2) / 34900(2026 80×1) 全字段 ===");
const [r] = await legacy.query("SELECT * FROM trade_order_item WHERE id IN (38402,34900)");
for (const row of r) {
  console.log(`\n--- item ${row.id} (${row.spu_name}) ---`);
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === "" || v === 0 || v === "0") continue;
    console.log(`  ${k} = ${v}`);
  }
}
await legacy.end();
