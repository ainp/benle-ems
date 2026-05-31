/**
 * verify-migrate-phase3-students - Phase 3a 学生/详情/学校验证
 *   node scripts/verify-migrate-phase3-students.mjs [--prod]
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

const idmapFile = join(process.cwd(), "scripts/migrate-legacy/_idmap", `03_students.${target}.json`);
if (!existsSync(idmapFile)) { console.error(`缺 idmap ${idmapFile}`); process.exit(1); }
const newIds = Object.values(JSON.parse(readFileSync(idmapFile, "utf8")).student || {});

let pass = 0, fail = 0;
const check = (l, c, d = "") => { if (c) { pass++; console.log(`  ✅ ${l}`); } else { fail++; console.log(`  ❌ ${l}  ${d}`); } };

async function main() {
  console.log(`\n===== Phase 3a 学生验证（${target.toUpperCase()}）迁入 ${newIds.length} 人 =====`);
  const campus = await prisma.campus.findFirst({ where: { name: "斗门珠峰校区" }, select: { id: true, organizationId: true } });
  check("斗门珠峰校区存在", !!campus);
  check("迁入学生数 ≥ 1080", newIds.length >= 1080, `${newIds.length}`);

  const students = await prisma.student.findMany({
    where: { id: { in: newIds } },
    select: { id: true, campusId: true, organizationId: true, gender: true, detail: { select: { campusSchoolId: true, normalizedGrade: true } } },
  });
  check("迁入学生全部存在", students.length === newIds.length, `${students.length}/${newIds.length}`);
  check("全部 campusId=斗门珠峰", students.every((s) => s.campusId === campus?.id));
  check("全部 organizationId=HQ（RLS 必需）", students.every((s) => s.organizationId === campus?.organizationId));
  check("全部有 StudentDetail", students.every((s) => s.detail), `缺 ${students.filter((s) => !s.detail).length}`);

  const withSchool = students.filter((s) => s.detail?.campusSchoolId).length;
  const MIN_SCHOOL_HITS = 740; // 命中下限基线（实测 749）；防 reviewed 别名表退化导致命中骤降
  check(`学校关联命中 ≥ ${MIN_SCHOOL_HITS}（防退化，基线 749）`, withSchool >= MIN_SCHOOL_HITS, `命中 ${withSchool}/${students.length}`);
  console.log(`  学校命中率: ${withSchool}/${students.length} = ${(withSchool / students.length * 100).toFixed(0)}%`);

  const ng = {};
  for (const s of students) { const g = s.detail?.normalizedGrade; ng[g ?? "null"] = (ng[g ?? "null"] || 0) + 1; }
  console.log(`  归一化年级分布:`, JSON.stringify(ng));
  const gd = { 1: 0, 2: 0, null: 0 };
  for (const s of students) gd[s.gender ?? "null"] = (gd[s.gender ?? "null"] || 0) + 1;
  console.log(`  性别分布:`, JSON.stringify(gd));

  // CampusSchool 关联数
  const csCount = await prisma.campusSchool.count({ where: { campusId: campus?.id } });
  check("CampusSchool(斗门珠峰) 已建", csCount > 0, `${csCount} 所学校`);

  // RLS 视角可见性（students 受 RLS）
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
    await tx.$executeRawUnsafe(`SELECT set_config('app.current_org_id', $1, true)`, campus.organizationId);
    await tx.$executeRawUnsafe(`SELECT set_config('app.enforce_rls', 'true', true)`);
    const rs = await tx.$queryRawUnsafe(`SELECT COUNT(*)::int n FROM students WHERE id = ANY($1)`, newIds);
    check("RLS 视角(ems_app+HQ)可见全部迁入学生", rs[0].n === newIds.length, `可见 ${rs[0].n}/${newIds.length}`);
  });

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
