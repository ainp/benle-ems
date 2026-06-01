import { PrismaClient } from "@prisma/client";
(async () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.PROD_DIRECT_URL });
  const orders = await prisma.order.count();
  const students = await prisma.student.count();
  const ch = await prisma.classHour.count();
  const items = await prisma.orderItem.count();
  const periods = await prisma.orderItemPeriod.count();
  const agreements = await prisma.agreement.count();
  console.log(JSON.stringify({ orders, students, ch, items, periods, agreements }));
  await prisma.$disconnect();
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
