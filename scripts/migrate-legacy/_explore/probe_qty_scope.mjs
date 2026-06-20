/**
 * 只读：量化「OrderItem.quantity>1 但 OrderItemPeriod.periodHours 未乘 quantity」的全量受影响订单。
 * 迁移已把旧库 trade_order_item.count 存进 OrderItem.quantity，故新库自包含可判定。
 */
import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";

const rawUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const url = rawUrl?.replace("postgres-claude:5432", "127.0.0.1:20432");
const prisma = new PrismaClient({ datasourceUrl: url });

// 全部 quantity != 1 的订单项（含课程项；商品/虚拟项 courseId 为 null 不建期）
const items = await prisma.orderItem.findMany({
  where: { quantity: { not: 1 } },
  select: {
    id: true, courseId: true, period: true, quantity: true, courseName: true,
    order: { select: { no: true, status: true, student: { select: { name: true } } } },
    periods: { select: { seqNo: true, periodHours: true, consumedHours: true } },
  },
  orderBy: { id: "asc" },
});

console.log(`共 ${items.length} 个 quantity≠1 的订单项\n`);

let courseItems = 0, periodUnderMigrated = 0, totalShortfallHours = 0;
const qtyDist = {};
const rows = [];
for (const it of items) {
  qtyDist[it.quantity] = (qtyDist[it.quantity] || 0) + 1;
  if (!it.courseId) continue; // 仅课程项有期/课时
  courseItems++;
  const expected = it.period * it.quantity;       // 应得课时
  const actual = it.periods.reduce((s, p) => s + (p.periodHours || 0), 0); // 实际迁移课时（全期合计）
  if (actual !== expected) {
    periodUnderMigrated++;
    totalShortfallHours += (expected - actual);
    rows.push({
      no: it.order?.no, stu: it.order?.student?.name, status: it.order?.status,
      course: it.courseName, period: it.period, qty: it.quantity,
      expected, actual, periods: it.periods.length, consumed: it.periods.reduce((s, p) => s + (p.consumedHours || 0), 0),
    });
  }
}

console.log(`quantity 分布:`, qtyDist);
console.log(`其中课程项 ${courseItems} 个；periodHours 少迁(actual≠period×qty) ${periodUnderMigrated} 个；课时缺口合计 ${totalShortfallHours}\n`);
console.log(`受影响明细（前 50）:`);
for (const r of rows.slice(0, 50))
  console.log(`  ${r.no} | ${r.stu} | status=${r.status} | ${r.course} | period=${r.period}×qty=${r.qty} 应得${r.expected} 实迁${r.actual}(${r.periods}期) consumed=${r.consumed}`);
if (rows.length > 50) console.log(`  ... 还有 ${rows.length - 50} 条`);

await prisma.$disconnect();
