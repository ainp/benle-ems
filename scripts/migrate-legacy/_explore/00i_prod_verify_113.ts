import { PrismaClient } from "@prisma/client";
const CAMPUS = "cmpudwyoe0002xr4qzp8fd6k0"; // dept 113 井岸
const ORG = "cmpqrtnez0000uvlzn147l2ug"; // HQ
(async () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.PROD_DIRECT_URL });
  const raw = <T = any>(s: string, ...p: any[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);

  // 全局计数
  const g = {
    orders: await prisma.order.count(),
    items: await prisma.orderItem.count(),
    periods: await prisma.orderItemPeriod.count(),
    agreements: await prisma.agreement.count(),
    classHours: await prisma.classHour.count(),
    students: await prisma.student.count(),
  };
  // 113 校区计数
  const c113 = {
    orders: await prisma.order.count({ where: { campusId: CAMPUS } }),
    students: await prisma.student.count({ where: { campusId: CAMPUS } }),
    classHours: await prisma.classHour.count({ where: { campusId: CAMPUS } }),
  };
  // 金额不变量违例（全局 + 113）
  const invAll = await raw<{ n: number }>(
    `SELECT COUNT(*)::int n FROM order_item_periods p JOIN order_items i ON p."orderItemId"=i.id
     WHERE p.tuition + p."textbookPaid" <> i."payPrice"`);
  const inv113 = await raw<{ n: number }>(
    `SELECT COUNT(*)::int n FROM order_item_periods p
       JOIN order_items i ON p."orderItemId"=i.id
       JOIN orders o ON i."orderId"=o.id
     WHERE o."campusId"=$1 AND p.tuition + p."textbookPaid" <> i."payPrice"`, CAMPUS);
  // 113 订单状态分布
  const statusDist = await raw<{ status: number; n: number }>(
    `SELECT status, COUNT(*)::int n FROM orders WHERE "campusId"=$1 GROUP BY status ORDER BY status`, CAMPUS);
  // 113 periodRemains 合计（课时账户对账）
  const prSum = await raw<{ s: number }>(
    `SELECT COALESCE(SUM("periodRemains"),0)::int s FROM class_hours WHERE "campusId"=$1`, CAMPUS);

  console.log("=== 全局计数 ===");
  console.log(JSON.stringify(g));
  console.log("=== 113 校区计数 ===");
  console.log(JSON.stringify(c113));
  console.log("=== 金额不变量违例（应全 0）===");
  console.log("全局:", Number(invAll[0].n), "| 113:", Number(inv113[0].n));
  console.log("=== 113 订单状态分布 ===");
  console.log(JSON.stringify(statusDist.map((r) => ({ status: r.status, n: Number(r.n) }))));
  console.log("=== 113 periodRemains 合计 ===");
  console.log(Number(prSum[0].s));
  await prisma.$disconnect();
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
