import mysql from "mysql2/promise";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
const conn = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});
const [r] = await conn.query(`SELECT no, status, pay_price, pay_time, cancel_time FROM trade_order WHERE no='o202403010845561'`);
console.log(r);
// 256 单旧库状态分布 + 已支付金额
const [d] = await conn.query(`
  SELECT o.status, count(*) n, sum(o.pay_price) pay FROM trade_order o
  WHERE o.no IN (SELECT no FROM trade_order WHERE deleted=0 AND tenant_id=1) AND o.deleted=0 AND o.tenant_id=1
    AND o.dept_id IN (113,114,115,116,117,118,119,121) AND o.create_time < '2026-06-01'
  GROUP BY o.status`);
console.log("（参考）8 dept 全量状态分布:", d);
await conn.end();
