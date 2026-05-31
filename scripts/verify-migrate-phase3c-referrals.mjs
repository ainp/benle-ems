/**
 * verify-migrate-phase3c-referrals - Phase 3c 转介绍验证
 *   node scripts/verify-migrate-phase3c-referrals.mjs [--prod]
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

const f = join(process.cwd(), "scripts/migrate-legacy/_idmap", `05_referrals.${target}.json`);
if (!existsSync(f)) { console.error(`缺 idmap ${f}`); process.exit(1); }
const refIds = Object.values(JSON.parse(readFileSync(f, "utf8")).referral || {});
const MIN_REF = 370; // 退化基线（实测 379）

let pass = 0, fail = 0;
const check = (l, c, d = "") => { if (c) { pass++; console.log(`  ✅ ${l}`); } else { fail++; console.log(`  ❌ ${l}  ${d}`); } };

async function main() {
  console.log(`\n===== Phase 3c 转介绍验证（${target.toUpperCase()}）迁入 ${refIds.length} 条 =====`);
  const campus = await prisma.campus.findFirst({ where: { name: "斗门珠峰校区" }, select: { id: true } });
  check("斗门珠峰校区存在", !!campus);
  check(`转介绍数 ≥ ${MIN_REF}（防退化，基线 379）`, refIds.length >= MIN_REF, `${refIds.length}`);

  const refs = await prisma.referral.findMany({ where: { id: { in: refIds } }, select: { id: true, referrerName: true, lead: { select: { campusId: true } } } });
  check("转介绍全部存在", refs.length === refIds.length, `${refs.length}/${refIds.length}`);
  check("全部挂斗门珠峰 lead", refs.every((r) => r.lead?.campusId === campus?.id), `异常 ${refs.filter((r) => r.lead?.campusId !== campus?.id).length}`);
  const named = refs.filter((r) => r.referrerName).length;
  check("referrerName 保留 > 0", named > 0, `${named}/${refs.length}`);
  console.log(`  介绍人名保留: ${named}/${refs.length}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
