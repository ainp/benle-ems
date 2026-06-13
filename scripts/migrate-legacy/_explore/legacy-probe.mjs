import mysql from "mysql2/promise";
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
const conn = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST,
  port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER,
  password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME,
  charset: "utf8mb4",
});
const [cols] = await conn.query("SHOW COLUMNS FROM student_class_hour");
console.log(cols.map((c) => `${c.Field} ${c.Type}`).join("\n"));
await conn.end();
