/**
 * verify-migrate-phase2-users - Phase 2 用户/角色/多校区验证
 *   node scripts/verify-migrate-phase2-users.mjs            # dev
 *   node scripts/verify-migrate-phase2-users.mjs --prod     # prod（PROD_DIRECT_URL）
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

const idmapFile = join(process.cwd(), "scripts/migrate-legacy/_idmap", `02_users.${target}.json`);
if (!existsSync(idmapFile)) { console.error(`缺 idmap ${idmapFile}（请先 apply）`); process.exit(1); }
const idmap = JSON.parse(readFileSync(idmapFile, "utf8"));
const newIds = Object.values(idmap.user || {});

let pass = 0, fail = 0;
const check = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✅ ${label}`); } else { fail++; console.log(`  ❌ ${label}  ${detail}`); }
};

async function main() {
  console.log(`\n===== Phase 2 用户验证（${target.toUpperCase()}）迁入 ${newIds.length} 人 =====`);
  const campus = await prisma.campus.findFirst({ where: { name: "斗门珠峰校区" }, select: { id: true } });
  check("斗门珠峰校区存在", !!campus);

  check("迁入用户数 ≥ 22", newIds.length >= 22, `实际 ${newIds.length}`);

  const users = await prisma.user.findMany({
    where: { id: { in: newIds } },
    select: { id: true, username: true, passwordHash: true, campusId: true,
      userRoles: { select: { role: { select: { code: true } } } },
      userCampuses: { select: { campusId: true } } },
  });
  check("迁入用户全部存在", users.length === newIds.length, `查到 ${users.length}/${newIds.length}`);

  // 共享员工（关联多校区，07b_link_shared_staff_campus）主校区按旧库主属归到其他校区，全量迁移后合理——
  // 仅校验「单校区员工」主校区=斗门珠峰；共享员工经下方 UserCampus(斗门珠峰) 关联校验覆盖。
  // Phase B 单校区时所有迁入用户都只关联斗门珠峰 → soloUsers=全部 → 等价原断言。
  const soloUsers = users.filter((u) => u.userCampuses.length <= 1);
  check("单校区员工主校区=斗门珠峰（共享员工跨校区豁免）", soloUsers.every((u) => u.campusId === campus?.id),
    `异常 ${soloUsers.filter((u) => u.campusId !== campus?.id).length} 人`);

  const allBcrypt = users.every((u) => /^\$2[aby]\$/.test(u.passwordHash));
  check("密码全部 $2a/$2b BCrypt（原样迁移）", allBcrypt,
    `非 BCrypt ${users.filter((u) => !/^\$2[aby]\$/.test(u.passwordHash)).length} 人`);

  check("全部关联 UserCampus(斗门珠峰)", users.every((u) => u.userCampuses.some((c) => c.campusId === campus?.id)));

  // 角色分布
  const roleDist = {};
  for (const u of users) for (const ur of u.userRoles) roleDist[ur.role.code] = (roleDist[ur.role.code] || 0) + 1;
  console.log("  角色分布:", JSON.stringify(roleDist));
  check("存在 teacher 角色", (roleDist.teacher || 0) > 0);
  check("存在 sales 角色", (roleDist.sales || 0) > 0);
  check("存在 campus_admin 角色", (roleDist.campus_admin || 0) > 0);

  // username 无重复（库内 partial unique 兜底）
  const dup = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int n FROM (SELECT username FROM users WHERE id = ANY($1) AND "deletedAt" IS NULL GROUP BY username HAVING COUNT(*)>1) t`,
    newIds);
  check("迁入用户 username 无重复", dup[0].n === 0, `重复 ${dup[0].n}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await prisma.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
