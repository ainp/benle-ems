import "dotenv/config";
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "fs";
import { getLegacyConn } from "../lib/etl";
const CAMPUS = "cmpuampd30002xrb0i7drlnv2"; // dev dept 113
(async () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  // idmap: legacy order id → new order id；构造 new→legacy 反查
  const idmap = JSON.parse(readFileSync("scripts/migrate-legacy/_idmap/05_orders.dev.d113.json", "utf8"));
  const new2legacy = new Map<string, string>();
  for (const [legacy, nw] of Object.entries(idmap.order as Record<string, string>)) new2legacy.set(nw, legacy);

  // H：有 06m 下游课时的 order（取 3）
  const withCh = await prisma.$queryRawUnsafe<{ orderId: string }[]>(
    `SELECT DISTINCT ch."orderId" FROM class_hours ch
     WHERE ch."campusId"=$1 AND ch."orderId" IS NOT NULL LIMIT 3`, CAMPUS);
  // N：无课时但有 item 的 order（取 3）
  const withoutCh = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT o.id FROM orders o
       JOIN order_items i ON i."orderId"=o.id
      WHERE o."campusId"=$1
        AND NOT EXISTS (SELECT 1 FROM class_hours ch WHERE ch."orderId"=o.id)
      GROUP BY o.id LIMIT 3`, CAMPUS);

  const H = withCh.map((r) => new2legacy.get(r.orderId)).filter(Boolean) as string[];
  const N = withoutCh.map((r) => new2legacy.get(r.id)).filter(Boolean) as string[];
  // N 各单的 legacy item id（移 idmap.orderItem 用，避免 delete+recreate 时 ghost）
  let Nitems: string[] = [];
  if (N.length) {
    const legacy = await getLegacyConn();
    const [rows] = await legacy.query<any[]>(
      `SELECT id FROM trade_order_item WHERE deleted=0 AND tenant_id=1 AND order_id IN (${N.join(",")})`);
    Nitems = rows.map((r) => String(r.id));
    await legacy.end();
  }
  console.log(JSON.stringify({ H, N, Nitems }));
  await prisma.$disconnect();
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
