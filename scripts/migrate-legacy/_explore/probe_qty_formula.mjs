/**
 * 只读：验证「总课时 = period × count」公式是否成立。
 * 旧库 student_class_hour.period 是旧系统权威课时账户。按 order_item_id 关联 trade_order_item，
 * 对比 sch.period 与 item.period / item.period×item.count，统计哪个公式吻合。
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import mysql from "mysql2/promise";

const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST,
  port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER,
  password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME,
  charset: "utf8mb4",
});

// 仅看 count>1 的 item，且该 item 有 live student_class_hour（order_item_id 关联）
const [rows] = await legacy.query(`
  SELECT oi.id oi_id, oi.period item_period, oi.count item_count,
         oi.spu_name, sch.period sch_period, sch.period_remains sch_remains, sch.season_tag
  FROM trade_order_item oi
  JOIN student_class_hour sch ON sch.order_item_id = oi.id AND sch.tenant_id=1 AND sch.deleted=0
  WHERE oi.count > 1
`);

console.log(`count>1 且有 live student_class_hour 的 item: ${rows.length} 条\n`);
let matchPeriodOnly = 0, matchPeriodXCount = 0, matchNeither = 0;
const samples = [];
for (const r of rows) {
  const p = Number(r.item_period), c = Number(r.item_count), sch = Number(r.sch_period);
  const eqP = Math.abs(sch - p) < 0.01;
  const eqPC = Math.abs(sch - p * c) < 0.01;
  if (eqPC) matchPeriodXCount++;
  else if (eqP) matchPeriodOnly++;
  else matchNeither++;
  if (samples.length < 25) samples.push({ p, c, sch, spu: r.spu_name, eqP, eqPC });
}
console.log(`公式吻合统计：`);
console.log(`  sch.period == period×count : ${matchPeriodXCount}`);
console.log(`  sch.period == period(忽略count): ${matchPeriodOnly}`);
console.log(`  两者都不吻合: ${matchNeither}\n`);
console.log(`样本:`);
for (const s of samples)
  console.log(`  period=${s.p} count=${s.c} → sch.period=${s.sch} | ==P×C:${s.eqPC} ==P:${s.eqP} | ${s.spu}`);

// 反向：count>1 但完全没有 live student_class_hour 的 item 有多少（这些是"账户缺失"型）
const [[noSch]] = await legacy.query(`
  SELECT COUNT(*) n FROM trade_order_item oi
  WHERE oi.count > 1
    AND NOT EXISTS (SELECT 1 FROM student_class_hour sch WHERE sch.order_item_id=oi.id AND sch.tenant_id=1 AND sch.deleted=0)
`);
console.log(`\ncount>1 且【无】live student_class_hour 的 item: ${noSch.n} 条（账户缺失型，靠订单期重建）`);

await legacy.end();
