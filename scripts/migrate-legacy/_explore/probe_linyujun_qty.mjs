/**
 * 只读探查：林煜俊（旧 student_id=21860）两张订单的「数量(count) × 课时(period)」迁移正确性。
 *   旧系统：o202606172119571 (40课时 × 数量2 = 80) + o202603131611191 (80课时 × 数量1 = 80) → 合计 160
 * 重点取 trade_order_item.count（数量）+ period（单位课时），对照新库 OrderItem.quantity/period + OrderItemPeriod.periodHours + ClassHour。
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import mysql from "mysql2/promise";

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

const NOS = ["o202606172119571", "o202603131611191"];

for (const no of NOS) {
  console.log(`\n================ 订单 ${no} ================`);
  // ---- 旧库 ----
  const [to] = await legacy.query("SELECT id, no, student_id, status FROM trade_order WHERE no=? LIMIT 1", [no]);
  if (!to.length) { console.log("  ⚠️ 旧库无此 trade_order"); continue; }
  const ord = to[0];
  console.log(`[旧库] trade_order id=${ord.id} student_id=${ord.student_id} status=${ord.status}`);
  const [items] = await legacy.query(
    "SELECT id, spu_id, spu_name, name, sku_id, period, period_type, count, pay_price, price FROM trade_order_item WHERE order_id=?", [ord.id]);
  for (const it of items)
    console.log(`  ITEM ${it.id} name=${it.name} spu=${it.spu_id}/${it.spu_name} period=${it.period} count=${it.count} 应得课时=period*count=${Number(it.period) * Number(it.count)} pay=${it.pay_price}`);

  // ---- 新库 ----
  const o = await prisma.order.findFirst({
    where: { no },
    select: {
      id: true, studentId: true, status: true,
      items: {
        select: {
          id: true, courseId: true, period: true, quantity: true, payPrice: true,
          periods: { select: { seqNo: true, periodHours: true, consumedHours: true, classId: true } },
        },
      },
    },
  });
  if (!o) { console.log("  ❌ 新库无此单"); continue; }
  for (const it of o.items) {
    console.log(`  [新库 OrderItem] period=${it.period} quantity=${it.quantity}  → 期数=${it.periods.length}`);
    for (const p of it.periods)
      console.log(`     期#${p.seqNo} periodHours=${p.periodHours} consumed=${p.consumedHours} classId=${p.classId}`);
  }
}

// ---- 该生全部 ClassHour（课时账户池）----
console.log(`\n================ 林煜俊 ClassHour 课时账户（新库）================`);
const [stuRow] = await legacy.query("SELECT id, name FROM student_info WHERE id=21860 LIMIT 1");
console.log(`旧库学生 ${stuRow[0]?.name} (21860)`);
// 旧库该生课时账户
const [allSch] = await legacy.query(
  "SELECT id, order_id, season_tag, course_tag, root_category_id, period, period_remains, deleted FROM student_class_hour WHERE student_id=21860 AND tenant_id=1");
const live = allSch.filter(s => s.deleted === 0);
console.log(`[旧库 student_class_hour] 总 ${allSch.length}（deleted=0 ${live.length}）合计 period=${live.reduce((s, c) => s + Number(c.period), 0)} remains=${live.reduce((s, c) => s + Number(c.period_remains), 0)}`);
for (const s of allSch)
  console.log(`   SCH ${s.id} order=${s.order_id} root=${s.root_category_id} seasonTag=${s.season_tag} ${s.period}/${s.period_remains} deleted=${s.deleted}`);

// 新库该生课时账户（先按旧 studentId 找新 studentId）
const firstOrder = await prisma.order.findFirst({ where: { no: NOS[0] }, select: { studentId: true } });
if (firstOrder) {
  const allCh = await prisma.classHour.findMany({
    where: { studentId: firstOrder.studentId },
    select: { id: true, orderId: true, accountType: true, rootCategoryId: true, seasonTag: true, period: true, periodRemains: true, deprecated: true },
  });
  console.log(`[新库 ClassHour] ${allCh.length} 条，合计 period=${allCh.reduce((s, c) => s + c.period, 0)} remains=${allCh.reduce((s, c) => s + c.periodRemains, 0)}`);
  for (const c of allCh)
    console.log(`   CH ${c.id} order=${c.orderId ?? "NULL"} acct=${c.accountType} root=${c.rootCategoryId} seasonTag=${c.seasonTag} ${c.period}/${c.periodRemains} deprecated=${c.deprecated}`);
}

await prisma.$disconnect();
await legacy.end();
