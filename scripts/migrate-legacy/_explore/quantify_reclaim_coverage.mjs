/**
 * 只读：游离钱包(order_id=NULL,period>0,范围65/66) 能否按
 *   (student_id, course_tag, root_category_id, season_year) 唯一配回一条 period=0 占位订单钱包。
 * 统计：唯一匹配/多义/无匹配 三类计数 + 课时量，评估「认领回原订单」修复的覆盖率。
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import mysql from "mysql2/promise";
const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT||"3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});

// 游离钱包（待认领）
const [orphans] = await legacy.query(
  `SELECT id, student_id, course_tag, root_category_id, season_year, season_tag, period
   FROM student_class_hour
   WHERE tenant_id=1 AND deleted=0 AND order_id IS NULL AND period>0 AND root_category_id IN (65,66)`);
// 占位订单钱包（被认领目标）：order_id 有值且 period=0
const [holders] = await legacy.query(
  `SELECT id, student_id, course_tag, root_category_id, season_year, season_tag, order_id, order_item_id
   FROM student_class_hour
   WHERE tenant_id=1 AND deleted=0 AND order_id IS NOT NULL AND period=0 AND root_category_id IN (65,66)`);

const key = (r) => `${r.student_id}|${r.course_tag}|${r.root_category_id}|${r.season_year}`;
const holderMap = new Map();
for (const h of holders) {
  const k = key(h); if (!holderMap.has(k)) holderMap.set(k, []); holderMap.get(k).push(h);
}
let uniq=0,uniqP=0, multi=0,multiP=0, none=0,noneP=0;
const noneSeasonTag = {};
for (const o of orphans) {
  const m = holderMap.get(key(o)) ?? [];
  const p = Number(o.period);
  if (m.length===1) { uniq++; uniqP+=p; }
  else if (m.length>1) { multi++; multiP+=p; }
  else { none++; noneP+=p; noneSeasonTag[o.season_tag]=(noneSeasonTag[o.season_tag]||0)+1; }
}
const tot = orphans.length, totP = orphans.reduce((s,o)=>s+Number(o.period),0);
const pct=(a,b)=>(b?((a/b)*100).toFixed(1):"0")+"%";
console.log(`游离钱包 ${tot} 条 / ${totP} 课时（范围65/66）`);
console.log(`  唯一可认领  ${uniq}(${pct(uniq,tot)}) / ${uniqP}课时(${pct(uniqP,totP)})`);
console.log(`  多义(>1占位) ${multi}(${pct(multi,tot)}) / ${multiP}课时`);
console.log(`  无占位匹配  ${none}(${pct(none,tot)}) / ${noneP}课时`);
console.log(`  无匹配 season_tag 分布(前10):`, Object.entries(noneSeasonTag).sort((a,b)=>b[1]-a[1]).slice(0,10));
await legacy.end();
