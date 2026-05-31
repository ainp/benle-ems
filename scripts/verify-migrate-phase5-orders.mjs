/**
 * verify-migrate-phase5-orders - Phase 5 订单验证
 *   node scripts/verify-migrate-phase5-orders.mjs [--prod]
 */
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const isProd = process.argv.includes("--prod");
const target = isProd ? "prod" : "dev";
const url = isProd ? process.env.PROD_DIRECT_URL : (process.env.DIRECT_URL ?? process.env.DATABASE_URL);
if (!url) { console.error(isProd ? "缺 PROD_DIRECT_URL" : "缺 DIRECT_URL"); process.exit(1); }
const prisma = new PrismaClient({ datasourceUrl: url });

const idmapDir = join(process.cwd(), "scripts/migrate-legacy/_idmap");
const load = (phase) => {
  const f = join(idmapDir, `${phase}.${target}.json`);
  if (!existsSync(f)) { console.error(`缺 idmap ${f}`); process.exit(1); }
  return JSON.parse(readFileSync(f, "utf8"));
};
const m = load("05_orders");
const org = load("01_org_campus");
const orderIds = Object.values(m.order || {});
const itemIds = Object.values(m.orderItem || {});
const orgId = org.org?.HQ;
const campusId = org.dept?.["114"];

let pass = 0, fail = 0;
const check = (l, c, d = "") => { if (c) { pass++; console.log(`  ✅ ${l}`); } else { fail++; console.log(`  ❌ ${l}  ${d}`); } };

async function main() {
  console.log(`\n===== Phase 5 订单验证（${target.toUpperCase()}）order ${orderIds.length}/item ${itemIds.length} =====`);
  check("idmap order ≥ 1800（防退化）", orderIds.length >= 1800, `${orderIds.length}`);
  check("idmap orderItem ≥ 2300（防退化）", itemIds.length >= 2300, `${itemIds.length}`);

  // 1. Order 存在 + 归属
  const orders = await prisma.order.findMany({
    where: { id: { in: orderIds } },
    select: { id: true, status: true, organizationId: true, campusId: true, studentId: true, payPrice: true },
  });
  check("Order 全部存在", orders.length === orderIds.length, `${orders.length}/${orderIds.length}`);
  check("Order 全 organizationId=HQ", orders.every((o) => o.organizationId === orgId), `异常 ${orders.filter((o) => o.organizationId !== orgId).length}`);
  check("Order 全 campusId=珠峰", orders.every((o) => o.campusId === campusId), `异常 ${orders.filter((o) => o.campusId !== campusId).length}`);
  check("Order 全有 studentId", orders.every((o) => !!o.studentId));

  // 2. 状态分布 ∈ {0,10,30}
  const sd = {};
  for (const o of orders) sd[o.status] = (sd[o.status] || 0) + 1;
  console.log(`  状态分布:`, JSON.stringify(sd));
  check("Order 状态全 ∈ {0,10,30}", orders.every((o) => [0, 10, 30].includes(o.status)));

  // 3. 学生关联有效（外键不悬空）
  const stuIds = [...new Set(orders.map((o) => o.studentId))];
  const stuN = await prisma.student.count({ where: { id: { in: stuIds } } });
  check("Order.studentId 全部指向存在的 Student", stuN === stuIds.length, `${stuN}/${stuIds.length}`);

  // 4. 金额不变量（独立复查）：每 period tuition+textbookPaid == 所属 item.payPrice
  const badAmt = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int n FROM order_item_periods p JOIN order_items i ON p."orderItemId"=i.id
     WHERE i."orderId" = ANY($1::text[]) AND p.tuition + p."textbookPaid" <> i."payPrice"`,
    orderIds,
  );
  check("金额不变量 period.tuition+textbookPaid == item.payPrice", Number(badAmt[0].n) === 0, `违例 ${badAmt[0].n}`);

  // 5. 订单级金额一致：项实付和 = 订单实付 + 订单级减项（调价/钱包/定金）。
  //    旧库订单级 adjust 在子项和之上再减 → sum(items) = payPrice + |adjust| + wallet + deposit；
  //    定金虚拟项不迁 → 实际 sum(items) <= 该上限。
  const badOrderSum = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int n FROM (
       SELECT o.id, (o."payPrice" + ABS(o."adjustPrice") + o."walletPrice" + o."depositPrice") cap, COALESCE(SUM(i."payPrice"),0) si
       FROM orders o LEFT JOIN order_items i ON i."orderId"=o.id
       WHERE o.id = ANY($1::text[]) GROUP BY o.id, o."payPrice", o."adjustPrice", o."walletPrice", o."depositPrice"
     ) t WHERE t.si > t.cap`,
    orderIds,
  );
  check("订单级 sum(items.payPrice) <= payPrice + |adjust| + wallet + deposit", Number(badOrderSum[0].n) === 0, `违例 ${badOrderSum[0].n}`);

  // 6. 期：全 seqNo=1（Phase4 1 SKU=1 期）
  const periodTotal = await prisma.orderItemPeriod.count({ where: { orderItem: { orderId: { in: orderIds } } } });
  const periodSeq1 = await prisma.orderItemPeriod.count({ where: { orderItem: { orderId: { in: orderIds } }, seqNo: 1 } });
  check("OrderItemPeriod 全 seqNo=1", periodTotal === periodSeq1, `${periodSeq1}/${periodTotal}`);

  // 7. 季节正确性：seasonal SKU 期 season 非空 / rolling SKU 期 season 为空（决策 E）
  const seasonViolation = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int n FROM order_item_periods p
       JOIN order_items i ON p."orderItemId"=i.id
       JOIN course_skus s ON i."skuId"=s.id
     WHERE i."orderId" = ANY($1::text[]) AND i."skuId" IS NOT NULL AND (
       (s.seasonality='seasonal' AND p.season IS NULL) OR
       (s.seasonality='rolling'  AND p.season IS NOT NULL)
     )`,
    orderIds,
  );
  check("季节口径：seasonal 期有 season / rolling 期 season=null", Number(seasonViolation[0].n) === 0, `违例 ${seasonViolation[0].n}`);
  const seasonDist = await prisma.$queryRawUnsafe(
    `SELECT (p.season IS NULL) season_null, COUNT(*)::int n FROM order_item_periods p
       JOIN order_items i ON p."orderItemId"=i.id
     WHERE i."orderId" = ANY($1::text[]) GROUP BY (p.season IS NULL)`,
    orderIds,
  );
  console.log(`  期 season 分布（true=rolling/null, false=有季节）:`, JSON.stringify(seasonDist.map((r) => ({ null: r.season_null, n: Number(r.n) }))));

  // 8. OrderItem 全关联有效 Order
  const items = await prisma.orderItem.findMany({ where: { id: { in: itemIds } }, select: { orderId: true } });
  const orderSet = new Set(orderIds);
  check("OrderItem 全关联本批 Order", items.every((i) => orderSet.has(i.orderId)), `异常 ${items.filter((i) => !orderSet.has(i.orderId)).length}`);

  // 9. Agreement 关联本批 Order
  const agN = await prisma.agreement.count({ where: { orderId: { in: orderIds } } });
  check("Agreement 已迁入（≥1600）", agN >= 1600, `${agN}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
