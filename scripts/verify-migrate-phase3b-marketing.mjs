/**
 * verify-migrate-phase3b-marketing - Phase 3b 线索/跟进/到访验证
 *   node scripts/verify-migrate-phase3b-marketing.mjs [--prod]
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

const f = join(process.cwd(), "scripts/migrate-legacy/_idmap", `04_marketing.${target}.json`);
if (!existsSync(f)) { console.error(`缺 idmap ${f}`); process.exit(1); }
const m = JSON.parse(readFileSync(f, "utf8"));
const leadIds = Object.values(m.lead || {}), fuIds = Object.values(m.followup || {}), visitIds = Object.values(m.visit || {});

// 退化基线
const MIN_LEAD = 1080, MIN_FU = 110, MIN_VISIT = 700;
let pass = 0, fail = 0;
const check = (l, c, d = "") => { if (c) { pass++; console.log(`  ✅ ${l}`); } else { fail++; console.log(`  ❌ ${l}  ${d}`); } };

async function main() {
  console.log(`\n===== Phase 3b 营销验证（${target.toUpperCase()}）lead ${leadIds.length}/follow ${fuIds.length}/visit ${visitIds.length} =====`);
  const campus = await prisma.campus.findFirst({ where: { name: "斗门珠峰校区" }, select: { id: true, organizationId: true } });
  check("斗门珠峰校区存在", !!campus);

  check(`Lead 数 ≥ ${MIN_LEAD}`, leadIds.length >= MIN_LEAD, `${leadIds.length}`);
  check(`FollowUp 数 ≥ ${MIN_FU}`, fuIds.length >= MIN_FU, `${fuIds.length}`);
  check(`Visit 数 ≥ ${MIN_VISIT}`, visitIds.length >= MIN_VISIT, `${visitIds.length}`);

  const leads = await prisma.lead.findMany({ where: { id: { in: leadIds } }, select: { campusId: true, organizationId: true, studentId: true } });
  check("Lead 全部存在", leads.length === leadIds.length, `${leads.length}/${leadIds.length}`);
  check("Lead 全 campusId=斗门珠峰", leads.every((l) => l.campusId === campus?.id));
  check("Lead 全 organizationId=HQ（RLS）", leads.every((l) => l.organizationId === campus?.organizationId));
  const stuOk = await prisma.student.count({ where: { id: { in: leads.map((l) => l.studentId) } } });
  check("Lead.studentId 全部关联有效学生", stuOk === new Set(leads.map((l) => l.studentId)).size, `${stuOk}`);

  const visits = await prisma.visit.findMany({ where: { id: { in: visitIds } }, select: { campusId: true, organizationId: true } });
  check("Visit 全 organizationId=HQ（RLS）", visits.every((v) => v.organizationId === campus?.organizationId));

  const fuWrong = await prisma.followUp.count({ where: { id: { in: fuIds }, campusId: { not: campus?.id } } });
  check("FollowUp 全 campusId=斗门珠峰", fuWrong === 0, `异常 ${fuWrong}`);

  // RLS 视角（Lead+Visit 受 RLS）
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
    await tx.$executeRawUnsafe(`SELECT set_config('app.current_org_id', $1, true)`, campus.organizationId);
    await tx.$executeRawUnsafe(`SELECT set_config('app.enforce_rls', 'true', true)`);
    const lr = await tx.$queryRawUnsafe(`SELECT COUNT(*)::int n FROM leads WHERE id = ANY($1)`, leadIds);
    const vr = await tx.$queryRawUnsafe(`SELECT COUNT(*)::int n FROM visits WHERE id = ANY($1)`, visitIds);
    check("RLS 视角可见全部 Lead", lr[0].n === leadIds.length, `${lr[0].n}/${leadIds.length}`);
    check("RLS 视角可见全部 Visit", vr[0].n === visitIds.length, `${vr[0].n}/${visitIds.length}`);
  });

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
