/**
 * verify-dual-account-migration - 双账户迁移归账验证（常规课/假期课）
 *
 * 验证 06m_class_hours / 08a_classes / 06n_dual_account_whitelist 把迁移数据正确归账：
 *   - 白名单含 3 个【历史】课程顶级品类 id（英文/中文戏剧+其他课程，按名解析，环境特定 cuid）
 *   - ClassHour：命中三桶全归账、accountType ↔ seasonTag 一致、隔离风险闸门=0、反向一致性=0
 *   - Class：迁移班级全归账、accountType ↔ season 一致
 *   - 行为：存在同时有正规+假期池的迁移学生，账户正确分离
 *
 *   npx tsx scripts/verify-dual-account-migration.mjs            # dev
 *   npx tsx scripts/verify-dual-account-migration.mjs --prod     # prod（需 PROD_DIRECT_URL 隧道）
 *
 * ⚠️ 用 tsx 跑（非 node）：需 import 迁移期权威 parseSeasonTag/seasonToAccountType 做独立复核，
 *    避免用 SQL ILIKE 等平行近似遮蔽 06m/06p 的真实归账口径（Codex stop-review 教训）。
 */
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import { parseSeasonTag, seasonToAccountType } from "./migrate-legacy/lib/season";

const isProd = process.argv.includes("--prod");
const target = isProd ? "prod" : "dev";
const url = isProd ? process.env.PROD_DIRECT_URL : (process.env.DIRECT_URL ?? process.env.DATABASE_URL);
if (!url) { console.error(isProd ? "缺 PROD_DIRECT_URL" : "缺 DIRECT_URL"); process.exit(1); }
const prisma = new PrismaClient({ datasourceUrl: url });

// 与 scripts/migrate-legacy/lib/course-fallback.ts 的 DUAL_ACCOUNT_LEGACY_ROOT_NAMES 一致
// 决策④（2026-06-20）：英文/中文戏剧 + 其他课程三桶全进双账户（恢复 2026-06-18 缩两桶前设计）；周边(63) 课时并入其他课程一并归账。
const LEGACY_ROOT_NAMES = ["【历史】英文戏剧课程", "【历史】中文戏剧课程", "【历史】其他课程"];

let pass = 0, fail = 0;
const check = (l, c, d = "") => { if (c) { pass++; console.log(`  ✅ ${l}`); } else { fail++; console.log(`  ❌ ${l}  ${d}`); } };
const n = (x) => Number(Array.isArray(x) ? x[0]?.n ?? 0 : x ?? 0);

async function main() {
  console.log(`\n===== 双账户迁移归账验证（${target.toUpperCase()}）=====`);

  // --- 白名单 ---
  const cfg = await prisma.systemConfig.findUnique({ where: { key: "dual_account_root_category_ids" }, select: { value: true } });
  check("白名单 SystemConfig 存在", !!cfg, "dual_account_root_category_ids 缺失");
  const whitelist = cfg ? JSON.parse(cfg.value) : [];
  const legacyCats = await prisma.courseCategory.findMany({ where: { name: { in: LEGACY_ROOT_NAMES }, parentId: null }, select: { id: true, name: true } });
  check(`【历史】顶级品类齐全（${LEGACY_ROOT_NAMES.length}）`, legacyCats.length === LEGACY_ROOT_NAMES.length, `实得 ${legacyCats.length}`);
  const legacyIds = legacyCats.map((c) => c.id);
  check("白名单含全部【历史】顶级品类 id", legacyIds.every((id) => whitelist.includes(id)), `缺 ${legacyIds.filter((id) => !whitelist.includes(id)).join(",")}`);
  check("白名单含默认 seed 品类", ["seed-cat-en-drama", "seed-cat-cn-drama"].every((id) => whitelist.includes(id)));

  // --- ClassHour 归账（命中三桶 = rootCategoryId ∈ 白名单）---
  const wlArr = whitelist;
  // 命中三桶全归账（accountType 非空）
  const chNullInScope = await prisma.$queryRaw`
    SELECT count(*)::int n FROM class_hours ch
    WHERE ch.deprecated=false AND ch."periodRemains">0
      AND ch."rootCategoryId" = ANY(${wlArr}) AND ch."accountType" IS NULL`;
  check("隔离风险闸门=0（白名单内却 accountType=NULL 的活跃课时）", n(chNullInScope) === 0, `${n(chNullInScope)} 行`);

  // 反向：accountType 非空但 rootCategoryId 不在白名单
  const chRev = await prisma.$queryRaw`
    SELECT count(*)::int n FROM class_hours ch
    WHERE ch."accountType" IS NOT NULL
      AND (ch."rootCategoryId" IS NULL OR NOT (ch."rootCategoryId" = ANY(${wlArr})))`;
  check("反向一致性=0（accountType 非空但不在白名单）", n(chRev) === 0, `${n(chRev)} 行`);

  // accountType ↔ seasonTag 一致：用迁移期**权威** parseSeasonTag + seasonToAccountType 独立复核
  // （不用 SQL ILIKE 近似，否则与 06m/06p 同款近似互相遮蔽中文夏暑冬寒/fall 口径漂移 — Codex 教训）
  const chSeason = await prisma.$queryRaw`
    SELECT id, "seasonTag", "accountType" FROM class_hours WHERE "accountType" IS NOT NULL AND deprecated=false`;
  const chBad = chSeason.filter((r) => r.accountType !== seasonToAccountType(parseSeasonTag(r.seasonTag).season));
  check("ClassHour accountType ↔ seasonTag 全一致（权威 parseSeasonTag）", chBad.length === 0, `${chBad.length} 不一致`);

  const chAcct = await prisma.$queryRaw`
    SELECT count(*) FILTER (WHERE "accountType"='regular')::int reg,
           count(*) FILTER (WHERE "accountType"='holiday')::int hol
    FROM class_hours WHERE "accountType" IS NOT NULL AND deprecated=false`;
  const reg = Number(chAcct[0].reg), hol = Number(chAcct[0].hol);
  console.log(`     · 已归账 ClassHour：正规 ${reg} / 假期 ${hol}`);
  check("存在已归账 ClassHour（正规+假期 > 0）", reg + hol > 0);

  // --- Class 归账 ---
  const clBad = await prisma.$queryRaw`
    SELECT count(*)::int n FROM classes
    WHERE "deletedAt" IS NULL AND "accountType" IS NOT NULL AND "accountType" <>
      (CASE WHEN season IN ('summer','winter') THEN 'holiday' ELSE 'regular' END)`;
  check("Class accountType ↔ season 全一致", n(clBad) === 0, `${n(clBad)} 不一致`);

  // 反向 scope（防 08a 强制全班归账 bug 复发）：已归账 Class 的顶级品类必须在白名单内。
  // Class 无 rootCategoryId 列 → join course_categories 解析 root = parentId ?? id（与 06p/08a 守卫等价）；
  // categoryId 为 null 也算违规（无品类班级不应被归账）。
  const clRev = await prisma.$queryRaw`
    SELECT count(*)::int n FROM classes cl
    LEFT JOIN course_categories c ON c.id = cl."categoryId"
    LEFT JOIN course_categories pc ON pc.id = c."parentId"
    WHERE cl."deletedAt" IS NULL AND cl."accountType" IS NOT NULL
      AND (cl."categoryId" IS NULL OR NOT (COALESCE(pc.id, c.id) = ANY(${wlArr})))`;
  check("Class 反向一致性=0（accountType 非空但顶级品类不在白名单）", n(clRev) === 0, `${n(clRev)} 行`);

  const clAcct = await prisma.$queryRaw`
    SELECT count(*) FILTER (WHERE "accountType" IS NOT NULL)::int acc,
           count(*) FILTER (WHERE "accountType" IS NULL AND season IS NOT NULL)::int nullseason
    FROM classes WHERE "deletedAt" IS NULL`;
  console.log(`     · 已归账 Class：${Number(clAcct[0].acc)}`);
  check("存在已归账 Class", Number(clAcct[0].acc) > 0);

  // --- 行为：同时有正规+假期池的迁移学生，账户分离 ---
  const dual = await prisma.$queryRaw`
    SELECT count(*)::int n FROM (
      SELECT "studentId" FROM class_hours
      WHERE "accountType" IS NOT NULL AND deprecated=false AND "periodRemains">0
      GROUP BY "studentId" HAVING count(DISTINCT "accountType")=2
    ) t`;
  check("存在同时有正规+假期账户的迁移学生（账户分桶生效）", n(dual) > 0, `${n(dual)} 名`);

  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  await prisma.$disconnect();
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
