/** 验证旧库 trade_order_item.price / material_price / pay_price 是 per-unit 还是 total（相对 count）。 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import mysql from "mysql2/promise";
const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
// 取若干 count>1 的 item，看 price*count 与 pay_price 的关系
const [rows] = await legacy.query(`
  SELECT id, spu_name, count, period, price, material_price, discount_price, adjust_price, pay_price
  FROM trade_order_item WHERE count > 1 AND deleted=0 ORDER BY id DESC LIMIT 20`);
console.log("id | count | period | price | material | discount | adjust | pay_price | price*count | pay≈price*c-disc?");
for (const r of rows) {
  const c = Number(r.count), price = Number(r.price), mat = Number(r.material_price);
  const disc = Number(r.discount_price), adj = Number(r.adjust_price), pay = Number(r.pay_price);
  console.log(`${r.id} | c=${c} | p=${r.period} | price=${price} mat=${mat} disc=${disc} adj=${adj} pay=${pay} | price*c=${price * c} | price*c-disc+mat=${price * c - disc + mat}`);
}
// 林煜俊 38402 专项
console.log("\n--- 38402 (秋季 40×2, 实付7100, 教材400, 原价3898/件) ---");
const [[it]] = await legacy.query("SELECT id,count,period,price,material_price,material_discount_price,discount_price,adjust_price,pay_price,coupon_price,combination_discount_price FROM trade_order_item WHERE id=38402");
console.log(it);
await legacy.end();
