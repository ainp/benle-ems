/**
 * 只读：(A) 印象城(dept119)近期单的订单页0课时分布 + 显示归属 vs 真丢失；
 *       (B) 全局"账户合计也=0"学生的旧库根因（是否 deleted=1 软删 / 全占位）。
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import mysql from "mysql2/promise";
const prisma = new PrismaClient({ datasourceUrl: (process.env.DIRECT_URL ?? process.env.DATABASE_URL)?.replace("postgres-claude:5432", "127.0.0.1:20432") });
const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST, port: parseInt(process.env.LEGACY_DB_PORT||"3306"),
  user: process.env.LEGACY_DB_USER, password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME, charset: "utf8mb4",
});

// --- 印象城 campusId ---
const campus = await prisma.campus.findFirst({ where: { name: { contains: "印象城" } }, select: { id: true, name: true } });
console.log(`印象城 campus: ${campus?.name} ${campus?.id}`);

const orders = await prisma.order.findMany({
  where: { campusId: campus.id, items: { some: { courseId: { not: null } } } },
  select: { id: true, no: true, studentId: true, createdAt: true,
    items: { select: { period: true, periods: { select: { season: true } } } } },
});
const chAgg = await prisma.classHour.groupBy({ by: ["orderId"], where: { orderId: { not: null }, deprecated: false }, _sum: { period: true } });
const boundByOrder = new Map(chAgg.map((r) => [r.orderId, r._sum.period ?? 0]));

let roll = { t:0,z:0 }, seas = { t:0,z:0 };
const zeroSids = new Set();
for (const o of orders) {
  const ih = o.items.reduce((s,it)=>s+(it.period??0),0); if (ih<=0) continue;
  const anySeason = o.items.some(it=>it.periods.some(p=>p.season!=null));
  const b = anySeason?seas:roll; b.t++;
  if ((boundByOrder.get(o.id)??0)===0) { b.z++; zeroSids.add(o.studentId); }
}
const pct=(a,b)=>(b?((a/b)*100).toFixed(1):"0")+"%";
console.log(`\n[印象城] rolling: 总 ${roll.t} 显示0 ${roll.z}(${pct(roll.z,roll.t)}) | seasonal: 总 ${seas.t} 显示0 ${seas.z}(${pct(seas.z,seas.t)})`);

// 印象城"显示0"学生课时是否仍在
const sids=[...zeroSids];
const stuCh = await prisma.classHour.groupBy({ by:["studentId"], where:{ studentId:{in:sids}, deprecated:false }, _sum:{period:true,periodRemains:true} });
const have = stuCh.filter(r=>(r._sum.period??0)>0);
const gap = sids.filter(s=>!have.find(h=>h.studentId===s));
console.log(`[印象城] 显示0学生 ${sids.length} | 账户仍有课时 ${have.length} | 账户也=0(疑似真缺口) ${gap.length}`);

// --- (B) 抽 5 个"账户也=0"学生，回旧库看其 student_class_hour 全貌(含 deleted) ---
if (gap.length) {
  console.log(`\n[根因抽样] 取印象城 5 个"账户也=0"学生回旧库：`);
  // 新→旧 student id：用 03_students idmap 反查太重，这里用 mobile/name 关联。直接用新库 student 拿 legacyId 字段（若有）
  const sample = gap.slice(0,5);
  const stus = await prisma.student.findMany({ where:{ id:{in:sample} }, select:{ id:true, name:true, mobile:true } });
  for (const st of stus) {
    // 旧库按 mobile 找 student_info → student_class_hour 全貌
    const [si] = await legacy.query("SELECT id,name FROM student_info WHERE mobile=? LIMIT 5", [st.mobile]);
    const ids = si.map(x=>x.id);
    if (!ids.length) { console.log(`  ${st.name}/${st.mobile}: 旧库无 student_info`); continue; }
    const [sch] = await legacy.query(`SELECT id,order_id,season_tag,period,period_remains,deleted FROM student_class_hour WHERE student_id IN (${ids.join(",")}) AND tenant_id=1`);
    const liveSum = sch.filter(s=>s.deleted===0).reduce((a,s)=>a+Number(s.period),0);
    const delSum = sch.filter(s=>s.deleted!==0).reduce((a,s)=>a+Number(s.period),0);
    console.log(`  ${st.name}/${st.mobile}: 旧库SCH ${sch.length} 条 | deleted=0合计period ${liveSum} | deleted=1合计period ${delSum}`);
    for (const s of sch.slice(0,6)) console.log(`      SCH ${s.id} order=${s.order_id} season=${s.season_tag} ${s.period}/${s.period_remains} deleted=${s.deleted}`);
  }
}
await prisma.$disconnect(); await legacy.end();
