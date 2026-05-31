/**
 * 06_explore_products - 旧产品体系探查（Phase 4，只读）
 * 搞清旧 product_spu/sku/category 如何表达课程（季节/课时/价格/教材）。
 */
import "dotenv/config";
import { config } from "dotenv";
import mysql from "mysql2/promise";
config({ path: ".env.development.local" });

async function desc(c: mysql.Connection, db: string, t: string) {
  console.log(`\n===== DESCRIBE ${t} =====`);
  const [cols] = await c.query<any[]>(
    `SELECT column_name n, column_type ty, column_comment cc FROM information_schema.columns
     WHERE table_schema=? AND table_name=? ORDER BY ordinal_position`, [db, t]);
  for (const x of cols) console.log(`  ${String(x.n).padEnd(22)} ${String(x.ty).padEnd(18)} ${x.cc || ""}`);
}

async function main() {
  const c = await mysql.createConnection({
    host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
    user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
    database: process.env.LEGACY_DB_NAME, charset: "utf8mb4", connectTimeout: 15000,
  });
  const db = process.env.LEGACY_DB_NAME!;
  console.log("✅ 已连接");

  for (const t of ["product_spu", "product_sku", "product_category", "product_sku_charge", "classes_course_info"]) {
    await desc(c, db, t);
  }

  // 样本
  console.log(`\n===== product_spu 样本（前3）=====`);
  const [spu] = await c.query<any[]>(`SELECT * FROM product_spu WHERE deleted=0 LIMIT 3`);
  console.log(JSON.stringify(spu, null, 1));

  console.log(`\n===== product_sku 样本（前3，关注 properties/课时/季节）=====`);
  const [sku] = await c.query<any[]>(`SELECT * FROM product_sku WHERE deleted=0 LIMIT 3`);
  console.log(JSON.stringify(sku, null, 1));

  console.log(`\n===== product_category 全部 =====`);
  const [cat] = await c.query<any[]>(`SELECT id, parent_id, name, sort, status FROM product_category WHERE deleted=0 ORDER BY parent_id, sort`);
  for (const x of cat) console.log(`  id=${String(x.id).padEnd(6)} parent=${String(x.parent_id).padEnd(6)} ${x.name}`);

  // 计数
  const [[cnt]] = await c.query<any[]>(
    `SELECT (SELECT COUNT(*) FROM product_spu WHERE deleted=0) spu,
            (SELECT COUNT(*) FROM product_sku WHERE deleted=0) sku,
            (SELECT COUNT(*) FROM product_category WHERE deleted=0) cat`);
  console.log(`\n计数: spu=${cnt.spu} sku=${cnt.sku} category=${cnt.cat}`);

  await c.end();
  console.log("\n✅ 完成（只读）");
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
