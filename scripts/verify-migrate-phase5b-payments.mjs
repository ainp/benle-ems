/**
 * verify-migrate-phase5b-payments - Phase 5 支付/定金验证
 *   node scripts/verify-migrate-phase5b-payments.mjs [--prod]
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
const m = load("06_payments");
const org = load("01_org_campus");
const ord = load("05_orders");
const paymentIds = Object.values(m.payment || {});
const depositIds = Object.values(m.deposit || {});
const orgId = org.org?.HQ;
const campusId = org.dept?.["114"];
const orderIdSet = new Set(Object.values(ord.order || {}));

let pass = 0, fail = 0;
const check = (l, c, d = "") => { if (c) { pass++; console.log(`  ✅ ${l}`); } else { fail++; console.log(`  ❌ ${l}  ${d}`); } };

async function main() {
  console.log(`\n===== Phase 5b 支付/定金验证（${target.toUpperCase()}）payment ${paymentIds.length}/deposit ${depositIds.length} =====`);
  check("idmap payment ≥ 1800（防退化）", paymentIds.length >= 1800, `${paymentIds.length}`);

  // 1. Payment 存在 + 归属 + 一对一
  const pays = await prisma.payment.findMany({
    where: { id: { in: paymentIds } },
    select: { id: true, orderId: true, organizationId: true, status: true, payMethod: true, subChannel: true, channelCode: true, bizType: true },
  });
  check("Payment 全部存在", pays.length === paymentIds.length, `${pays.length}/${paymentIds.length}`);
  check("Payment 全 organizationId=HQ", pays.every((p) => p.organizationId === orgId));
  check("Payment 全 bizType=order", pays.every((p) => p.bizType === "order"));
  check("Payment 全关联本批 Order", pays.every((p) => p.orderId && orderIdSet.has(p.orderId)), `异常 ${pays.filter((p) => !orderIdSet.has(p.orderId)).length}`);
  const distinctOrder = new Set(pays.map((p) => p.orderId));
  check("Payment.orderId 一对一（无重复）", distinctOrder.size === pays.length, `${distinctOrder.size}/${pays.length}`);

  // 2. 支付方式 + 渠道映射正确（决策 A）
  check("payMethod 全 ∈ {offline,wechat,alipay,null}", pays.every((p) => [null, "offline", "wechat", "alipay"].includes(p.payMethod)));
  check("status 全 ∈ {0,10}", pays.every((p) => [0, 10].includes(p.status)));
  const supervise = pays.filter((p) => p.channelCode === "offline_national_supervise");
  check("supervise→offline/national_supervise 映射正确", supervise.every((p) => p.payMethod === "offline" && p.subChannel === "national_supervise"), `${supervise.length} 条`);
  const pmDist = {};
  for (const p of pays) pmDist[p.payMethod ?? "null"] = (pmDist[p.payMethod ?? "null"] || 0) + 1;
  console.log(`  payMethod 分布:`, JSON.stringify(pmDist));

  // 3. 已支付 Payment.price == Order.payPrice
  const badPrice = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int n FROM payments p JOIN orders o ON p."orderId"=o.id
     WHERE p.id = ANY($1::text[]) AND p.status=10 AND p.price <> o."payPrice"`,
    paymentIds,
  );
  check("已支付 Payment.price == Order.payPrice", Number(badPrice[0].n) === 0, `违例 ${badPrice[0].n}`);

  // 4. Deposit（钱包余额→定金）
  const deps = await prisma.deposit.findMany({ where: { id: { in: depositIds } }, select: { id: true, studentId: true, campusId: true, amount: true, status: true } });
  check("Deposit 全部存在", deps.length === depositIds.length, `${deps.length}/${depositIds.length}`);
  check("Deposit 全 status=1（可用）", deps.every((d) => d.status === 1));
  check("Deposit 全 amount > 0", deps.every((d) => d.amount > 0), `异常 ${deps.filter((d) => !(d.amount > 0)).length}`);
  check("Deposit 全 campusId=珠峰", deps.every((d) => d.campusId === campusId));
  const dStu = new Set(deps.map((d) => d.studentId));
  check("Deposit 每学生最多 1 条（汇总正确）", dStu.size === deps.length, `${dStu.size}/${deps.length}`);
  const stuN = await prisma.student.count({ where: { id: { in: [...dStu] } } });
  check("Deposit.studentId 全部指向存在的 Student", stuN === dStu.size, `${stuN}/${dStu.size}`);
  const totalDep = deps.reduce((s, d) => s + d.amount, 0);
  console.log(`  Deposit 合计: ¥${(totalDep / 100).toFixed(2)}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
