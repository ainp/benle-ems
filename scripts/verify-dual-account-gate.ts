/**
 * verify-dual-account-gate - 双账户上线前置闸门(plan_dual_account §6.1 / §10.2)
 *
 * 部署前**必跑**:活跃历史 ClassHour(accountType=NULL)命中现行品类白名单的数量必须 = 0。
 *   >0 表示存在「命中现行品类却未打 accountType」的隔离余额(已付课时读不到)→ 必须先跑
 *   06p 定向回填(plan §6.2)再上线,否则中止部署。
 *
 * 与 verify-dual-account-migration.ts 的区别:那个验证「迁移归账正确」(命中即归账);
 *   本闸门验证「上线安全」(无命中现行品类的未归账活跃余额),是部署放行的硬门禁。
 *
 *   npx tsx scripts/verify-dual-account-gate.ts          # dev
 *   npx tsx scripts/verify-dual-account-gate.ts --prod   # prod(需 PROD_DIRECT_URL 隧道)
 */
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";

const isProd = process.argv.includes("--prod");
const target = isProd ? "PROD" : "DEV";
const url = isProd ? process.env.PROD_DIRECT_URL : (process.env.DIRECT_URL ?? process.env.DATABASE_URL);
if (!url) { console.error(isProd ? "缺 PROD_DIRECT_URL" : "缺 DIRECT_URL"); process.exit(1); }
const prisma = new PrismaClient({ datasourceUrl: url });

// 与 src/lib/account-type-constants.ts 默认值一致(白名单缺失时兜底)
const DEFAULT_WHITELIST = ["seed-cat-en-drama", "seed-cat-cn-drama"];

async function main() {
  console.log(`\n===== 双账户上线前置闸门(${target})=====`);

  // 1. 白名单(SystemConfig 优先,缺失用代码默认值 —— 与 getDualAccountRootCategoryIds fail-closed 同口径)
  const cfg = await prisma.systemConfig.findUnique({
    where: { key: "dual_account_root_category_ids" },
    select: { value: true },
  });
  let whitelist: string[];
  if (cfg?.value == null) {
    whitelist = [...DEFAULT_WHITELIST];
    console.log(`  白名单来源:代码默认值(SystemConfig 未配置)`);
  } else {
    const parsed = JSON.parse(cfg.value);
    if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((x) => typeof x === "string" && x)) {
      console.error(`❌ 白名单非法(非空字符串数组):${cfg.value}`);
      await prisma.$disconnect();
      process.exit(1);
    }
    whitelist = parsed;
    console.log(`  白名单来源:SystemConfig`);
  }
  console.log(`  白名单(${whitelist.length}):${whitelist.join(", ")}`);

  // 2. 闸门 SQL(plan §10.2):活跃历史 ClassHour 命中现行品类 = 0
  //    命中口径与 isDualAccountRootCategory 等价:course.categoryId(经一层 root) 或 已回填的 rootCategoryId
  //    任一落入白名单即算命中。LEFT JOIN courses 兼容 courseId=null 的现行体系课时(不会进此分母,因带 accountType)。
  const rows = await prisma.$queryRaw<{ hit: number }[]>`
    SELECT count(*)::int hit
    FROM class_hours ch
    LEFT JOIN courses c ON c.id = ch."courseId"
    LEFT JOIN course_categories cat ON cat.id = c."categoryId"
    WHERE ch.deprecated = false AND ch."periodRemains" > 0 AND ch."accountType" IS NULL
      AND (
        COALESCE(cat."parentId", cat.id) = ANY(${whitelist})
        OR ch."rootCategoryId" = ANY(${whitelist})
      )`;
  const hit = Number(rows[0]?.hit ?? 0);

  // 2b. 反盲点自证(反向断言律):命中白名单的活跃课时总数(不分 accountType)。
  //     若该数 > 0 而闸门指标 hit = 0 → 证明 JOIN/COALESCE 命中逻辑有效且命中者全已归账;
  //     若该数 = 0 → 警告 JOIN 命中逻辑可能失效(白名单内零课时,闸门恒 0 的假绿风险)。
  const inWl = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int n
    FROM class_hours ch
    LEFT JOIN courses c ON c.id = ch."courseId"
    LEFT JOIN course_categories cat ON cat.id = c."categoryId"
    WHERE ch.deprecated = false AND ch."periodRemains" > 0
      AND (
        COALESCE(cat."parentId", cat.id) = ANY(${whitelist})
        OR ch."rootCategoryId" = ANY(${whitelist})
      )`;
  const inWlTotal = Number(inWl[0]?.n ?? 0);

  // 3. 参考量:已归账活跃课时 + 活跃历史(NULL)总量
  const acc = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int n FROM class_hours WHERE deprecated=false AND "periodRemains">0 AND "accountType" IS NOT NULL`;
  const nul = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int n FROM class_hours WHERE deprecated=false AND "periodRemains">0 AND "accountType" IS NULL`;

  console.log(`  已归账活跃课时(accountType 非空):${Number(acc[0]?.n ?? 0)}`);
  console.log(`  历史活跃课时(accountType=NULL):${Number(nul[0]?.n ?? 0)}`);
  console.log(`  命中白名单活跃课时总数(自证 JOIN 有效):${inWlTotal}(已归账 ${inWlTotal - hit} / 未归账 ${hit})`);
  console.log(`  ⮑ 闸门指标(命中现行品类却未归账):${hit}`);
  if (inWlTotal === 0) {
    console.log(`  ⚠️ 命中白名单总数=0:白名单内无活跃课时,闸门恒 0 仅因无数据(非命中逻辑已验证)。`);
  }

  await prisma.$disconnect();
  if (hit === 0) {
    console.log(`\n✅ 闸门通过:无「命中现行品类却未归账」的隔离余额,可放行部署。`);
    process.exit(0);
  }
  console.log(`\n❌ 闸门拦截:${hit} 条命中现行品类却 accountType=NULL → 先跑 06p_backfill_account_type 回填(plan §6.2)再部署。`);
  process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
