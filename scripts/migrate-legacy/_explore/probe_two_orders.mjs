/**
 * 只读探查：对比「迁移正确(40/40)」vs「迁移错误(0/0)」两张 rolling 订单在 新库 + 旧库 的全量数据。
 *   方恩瞳 o202606021425511  → 错误 0/0
 *   龙维燊 o202606061821521  → 正确 40/40
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import mysql from "mysql2/promise";

// DIRECT_URL 指向容器内 host(postgres-claude:5432)；从宿主机跑须改写成映射端口 127.0.0.1:20432（凭证不变、不打印）
const rawUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const url = rawUrl?.replace("postgres-claude:5432", "127.0.0.1:20432");
const prisma = new PrismaClient({ datasourceUrl: url });
const legacy = await mysql.createConnection({
  host: process.env.LEGACY_DB_HOST,
  port: parseInt(process.env.LEGACY_DB_PORT || "3306"),
  user: process.env.LEGACY_DB_USER,
  password: process.env.LEGACY_DB_PASSWORD,
  database: process.env.LEGACY_DB_NAME,
  charset: "utf8mb4",
});

const NOS = ["o202606021425511", "o202606061821521"];

for (const no of NOS) {
  console.log(`\n\n================ 订单 ${no} ================`);
  // ---- 新库 ----
  const o = await prisma.order.findFirst({
    where: { no },
    select: {
      id: true, no: true, studentId: true, status: true, businessType: true, createdAt: true,
      student: { select: { name: true } },
      items: {
        select: {
          id: true, courseId: true, skuId: true, period: true, payPrice: true,
          course: { select: { name: true, categoryId: true, category: { select: { name: true, parentId: true } } } },
          sku: { select: { seasonality: true, name: true } },
          periods: { select: { seqNo: true, season: true, seasonYear: true, periodHours: true, classId: true } },
        },
      },
    },
  });
  if (!o) { console.log("  ❌ 新库无此单"); continue; }
  console.log(`[新库] 学生=${o.student?.name} status=${o.status} businessType=${o.businessType} createdAt=${o.createdAt?.toISOString()}`);
  for (const it of o.items) {
    console.log(`  OrderItem ${it.id} course=${it.course?.name} cat=${it.course?.category?.name}(parent=${it.course?.category?.parentId ?? "ROOT"}) sku=${it.sku?.name}/seasonality=${it.sku?.seasonality} period=${it.period}`);
    for (const p of it.periods) console.log(`    期#${p.seqNo} season=${p.season} year=${p.seasonYear} hours=${p.periodHours} classId=${p.classId}`);
  }
  // 新库 ClassHour（按 orderId）
  const chs = await prisma.classHour.findMany({
    where: { orderId: o.id },
    select: { id: true, courseId: true, orderItemId: true, accountType: true, rootCategoryId: true, seasonTag: true, courseTag: true, period: true, periodRemains: true, deprecated: true },
  });
  console.log(`  [新库 ClassHour by orderId] ${chs.length} 条`);
  for (const c of chs) console.log(`    CH ${c.id} acct=${c.accountType} root=${c.rootCategoryId} seasonTag=${c.seasonTag} period=${c.period}/${c.periodRemains} deprecated=${c.deprecated} oi=${c.orderItemId}`);

  // 新库 ClassHour（按 studentId 全量，看该生所有钱包）
  const allCh = await prisma.classHour.findMany({
    where: { studentId: o.studentId },
    select: { id: true, orderId: true, accountType: true, rootCategoryId: true, seasonTag: true, period: true, periodRemains: true },
  });
  console.log(`  [新库 该生全部 ClassHour] ${allCh.length} 条，合计 period=${allCh.reduce((s,c)=>s+c.period,0)} remains=${allCh.reduce((s,c)=>s+c.periodRemains,0)}`);
  for (const c of allCh) console.log(`      · CH ${c.id} orderId=${c.orderId ?? "NULL"} acct=${c.accountType} root=${c.rootCategoryId} seasonTag=${c.seasonTag} ${c.period}/${c.periodRemains}`);

  // ---- 旧库 ----
  const [to] = await legacy.query("SELECT id, no, student_id, status, dept_id, create_time FROM trade_order WHERE no=? LIMIT 1", [no]);
  if (!to.length) { console.log("  ⚠️ 旧库无此 trade_order"); continue; }
  const ord = to[0];
  console.log(`[旧库] trade_order id=${ord.id} student_id=${ord.student_id} status=${ord.status} dept_id=${ord.dept_id} create_time=${ord.create_time}`);
  const [items] = await legacy.query("SELECT id, spu_id, spu_name, name, sku_id, period, period_type FROM trade_order_item WHERE order_id=?", [ord.id]);
  for (const it of items) console.log(`  trade_order_item ${it.id} name=${it.name} spu=${it.spu_id}/${it.spu_name} sku=${it.sku_id} period=${it.period} ptype=${it.period_type}`);
  // 旧库 student_class_hour（按 order_id）
  const [sch] = await legacy.query("SELECT id, student_id, order_id, order_item_id, course_id, root_category_id, season_tag, course_tag, period, period_remains, period_type, deleted, create_time FROM student_class_hour WHERE order_id=?", [ord.id]);
  console.log(`  [旧库 student_class_hour by order_id] ${sch.length} 条`);
  for (const s of sch) console.log(`    SCH ${s.id} student=${s.student_id} oi=${s.order_item_id} course=${s.course_id} root=${s.root_category_id} seasonTag=${s.season_tag} period=${s.period}/${s.period_remains} ptype=${s.period_type} deleted=${s.deleted}`);
  // 旧库 student_class_hour（按 student_id 全量）
  const [allSch] = await legacy.query("SELECT id, order_id, season_tag, period, period_remains, deleted FROM student_class_hour WHERE student_id=? AND tenant_id=1", [ord.student_id]);
  const live = allSch.filter(s => s.deleted === 0);
  console.log(`  [旧库 该生全部 student_class_hour] 总 ${allSch.length}（deleted=0 ${live.length}）合计(deleted=0) period=${live.reduce((s,c)=>s+Number(c.period),0)} remains=${live.reduce((s,c)=>s+Number(c.period_remains),0)}`);
  for (const s of allSch) console.log(`    SCH ${s.id} order=${s.order_id} seasonTag=${s.season_tag} period=${s.period}/${s.period_remains} deleted=${s.deleted}`);
}

await prisma.$disconnect();
await legacy.end();
