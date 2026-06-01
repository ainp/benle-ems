import "dotenv/config";
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
const CAMPUS = "cmpuampd30002xrb0i7drlnv2"; // dev dept 113
(async () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  const orders = await prisma.order.count({ where: { campusId: CAMPUS } });
  const items = await prisma.orderItem.count({ where: { order: { campusId: CAMPUS } } });
  const periods = await prisma.orderItemPeriod.count({ where: { orderItem: { order: { campusId: CAMPUS } } } });
  const agreements = await prisma.agreement.count({ where: { order: { campusId: CAMPUS } } });
  const classHours = await prisma.classHour.count({ where: { campusId: CAMPUS } });
  const chLinked = await prisma.classHour.count({ where: { campusId: CAMPUS, orderItemId: { not: null } } });
  console.log(JSON.stringify({ orders, items, periods, agreements, classHours, chLinked }));
  await prisma.$disconnect();
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
