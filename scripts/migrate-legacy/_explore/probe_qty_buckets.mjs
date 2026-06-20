import { config } from "dotenv";
config({ path: ".env.development" });
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
const rawUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const prisma = new PrismaClient({ datasourceUrl: rawUrl?.replace("postgres-claude:5432", "127.0.0.1:20432") });

const items = await prisma.orderItem.findMany({
  where: { quantity: { not: 1 }, courseId: { not: null } },
  select: {
    period: true, quantity: true,
    order: { select: { no: true, status: true, studentId: true } },
    periods: { select: { periodHours: true } },
  },
});
const affectedOrders = new Set(), affectedStudents = new Set();
const byStatus = {};
let shortfall = 0, items_affected = 0;
for (const it of items) {
  const expected = it.period * it.quantity;
  const actual = it.periods.reduce((s, p) => s + (p.periodHours || 0), 0);
  if (actual === expected) continue;
  items_affected++;
  shortfall += expected - actual;
  affectedOrders.add(it.order?.no);
  affectedStudents.add(it.order?.studentId);
  const st = it.order?.status ?? "?";
  byStatus[st] = byStatus[st] || { items: 0, shortfall: 0 };
  byStatus[st].items++; byStatus[st].shortfall += expected - actual;
}
console.log(`受影响课程项 ${items_affected} | 去重订单 ${affectedOrders.size} | 去重学生 ${affectedStudents.size} | 课时缺口 ${shortfall}`);
console.log(`按订单 status 分桶（status 10=已对账/已支付, 0=未支付, 20=已完成, 30=已取消, 40=已退费）:`);
for (const [st, v] of Object.entries(byStatus).sort()) console.log(`  status=${st}: ${v.items} 项, 缺口 ${v.shortfall} 课时`);

// 总课时盘点：所有课程项应得 vs 实迁
const allCourseItems = await prisma.orderItem.findMany({
  where: { courseId: { not: null } },
  select: { period: true, quantity: true, periods: { select: { periodHours: true } } },
});
let totalExpected = 0, totalActual = 0;
for (const it of allCourseItems) {
  totalExpected += it.period * it.quantity;
  totalActual += it.periods.reduce((s, p) => s + (p.periodHours || 0), 0);
}
console.log(`\n全部课程项 ${allCourseItems.length}：应得课时合计 ${totalExpected} | 实迁 ${totalActual} | 缺口 ${totalExpected - totalActual}（占比 ${((totalExpected - totalActual) / totalExpected * 100).toFixed(1)}%）`);
await prisma.$disconnect();
