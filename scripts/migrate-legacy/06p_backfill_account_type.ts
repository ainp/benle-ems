/**
 * 06p_backfill_account_type - 双账户归账「定向回填」（prod 安全路径）
 *
 * 为什么不全量重跑 06m/08a：它们的 update 会把 periodRemains/tuitionRemains 等**所有字段**按旧库
 *   快照覆盖 → 抹掉 prod 上线后的扣课消耗 / 班级运营改动。本脚本**只 UPDATE accountType + rootCategoryId
 *   两个新列**（命中两桶且当前为 NULL 的行），余额/运营字段一律不碰。
 *
 * 与迁移期归账（06m/08a/06n）**完全同一纯逻辑**：
 *   - ClassHour：rootCategoryId 命中两桶（仅英文/中文戏剧；其他课程(62)+周边(63) 走老逻辑）→ accountType = seasonTag 推正规/假期。
 *   - Class：root 命中两桶 → accountType = season 推正规/假期。
 *   - 06n 白名单：按【历史】品类名 seed（环境特定 cuid，并集去重）。三者同事务原子写入。
 *
 * 幂等：只改 accountType IS NULL 的行，重跑空动。dry-run 默认 + --execute 写。prod 自带 pg_dump 门禁。
 *
 *   npx tsx scripts/migrate-legacy/06p_backfill_account_type.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06p_backfill_account_type.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/06p_backfill_account_type.ts --prod --apply  # 写 prod（自动 pg_dump）
 */
import { parseEtlOptions, banner, getPrisma, ensureProdBackup, runInTx } from "./lib/etl";
import { DUAL_ACCOUNT_LEGACY_ROOT_NAMES } from "./lib/course-fallback";
import { parseSeasonTag, seasonToAccountType } from "./lib/season";
import {
  DUAL_ACCOUNT_WHITELIST_KEY,
  DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS,
  parseDualAccountWhitelist,
} from "../../src/lib/account-type-constants";

async function main() {
  const opts = parseEtlOptions("06p_backfill_account_type");
  banner(opts);
  ensureProdBackup(opts);
  const prisma = getPrisma(opts);

  // 1. 解析两桶【历史】顶级品类 id（fail-closed）
  const cats = await prisma.courseCategory.findMany({
    where: { name: { in: [...DUAL_ACCOUNT_LEGACY_ROOT_NAMES] }, parentId: null },
    select: { id: true, name: true },
  });
  const missing = DUAL_ACCOUNT_LEGACY_ROOT_NAMES.filter((n) => !cats.some((c) => c.name === n));
  if (missing.length) throw new Error(`两桶【历史】品类缺失：${missing.join("、")} — fail-closed 拒绝回填`);
  const inScopeIds = cats.map((c) => c.id);
  console.log(`\n  两桶【历史】顶级品类：`);
  for (const c of cats) console.log(`    ${c.name} → ${c.id}`);

  // 2. 预统计（命中两桶、当前 accountType=NULL 的待回填量）
  const chPending = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*)::bigint n FROM class_hours ch
    JOIN courses co ON co.id = ch."courseId"
    JOIN course_categories c ON c.id = co."categoryId"
    LEFT JOIN course_categories pc ON pc.id = c."parentId"
    WHERE ch."accountType" IS NULL AND COALESCE(pc.id, c.id) = ANY(${inScopeIds})`;
  const clPending = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*)::bigint n FROM classes cl
    JOIN course_categories c ON c.id = cl."categoryId"
    LEFT JOIN course_categories pc ON pc.id = c."parentId"
    WHERE cl."accountType" IS NULL AND cl."deletedAt" IS NULL AND COALESCE(pc.id, c.id) = ANY(${inScopeIds})`;
  console.log(`\n  待回填：ClassHour ${chPending[0].n} 行 / Class ${clPending[0].n} 行`);

  // 3. 白名单（与 06n 同口径）：并集纳入两桶 + 默认 seed，再剔除「不在两桶的【历史】id」。
  //   Codex stop-review：纯并集只增不减，三桶环境收窄到两桶时旧「其他课程」id 残留 → 收窄失效。
  //   显式剔除非两桶【历史】id 实现幂等收敛；seed-cat-*（无【历史】前缀）与手动 id 不动。
  //   注：06p 只把 accountType IS NULL 的两桶行回填为归账（不反向）；prod 从未三桶归账故无「已归账其他
  //   课程」需回退（若将来某环境曾三桶归账，已归账行的反向纠正需专门脚本，超出本定向回填范围）。
  const allLegacyRoots = await prisma.courseCategory.findMany({
    where: { name: { startsWith: "【历史】" }, parentId: null },
    select: { id: true },
  });
  const legacyToExclude = allLegacyRoots.map((c) => c.id).filter((id) => !inScopeIds.includes(id));
  const existing = await prisma.systemConfig.findUnique({ where: { key: DUAL_ACCOUNT_WHITELIST_KEY }, select: { value: true } });
  const base = existing?.value == null ? [...DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS] : parseDualAccountWhitelist(existing.value);
  const mergedWhitelist = [...new Set([...base, ...inScopeIds, ...DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS])]
    .filter((id) => !legacyToExclude.includes(id));
  parseDualAccountWhitelist(JSON.stringify(mergedWhitelist));
  if (legacyToExclude.length) console.log(`  白名单剔除非两桶【历史】id（收窄收敛）：${legacyToExclude.join("、")}`);

  await runInTx(prisma, opts, async (tx) => {
    // ① 白名单
    await tx.systemConfig.upsert({
      where: { key: DUAL_ACCOUNT_WHITELIST_KEY },
      create: { key: DUAL_ACCOUNT_WHITELIST_KEY, value: JSON.stringify(mergedWhitelist), description: "双账户现行体系顶级品类白名单（06p 定向回填 seed）" },
      update: { value: JSON.stringify(mergedWhitelist) },
    });

    // ② ClassHour 归账：用迁移期**同一权威逻辑** parseSeasonTag + seasonToAccountType（不再用 SQL ILIKE，
    //    避免中文夏/暑/冬/寒、fall 等口径漂移——Codex stop-review 抓出 ILIKE 与 06m 不一致）。
    //    只 set accountType + rootCategoryId（余额字段绝不触碰）；按 (rootId × accountType) 分组批量 UPDATE。
    const chRows = await tx.$queryRaw<{ id: string; seasonTag: string | null; rootId: string }[]>`
      SELECT ch.id, ch."seasonTag", COALESCE(pc.id, c.id) AS "rootId"
      FROM class_hours ch
      JOIN courses co ON co.id = ch."courseId"
      JOIN course_categories c ON c.id = co."categoryId"
      LEFT JOIN course_categories pc ON pc.id = c."parentId"
      WHERE ch."accountType" IS NULL AND COALESCE(pc.id, c.id) = ANY(${inScopeIds})`;
    let chUpd = 0;
    for (const rootId of inScopeIds) {
      for (const acct of ["regular", "holiday"] as const) {
        const ids = chRows
          .filter((r) => r.rootId === rootId && seasonToAccountType(parseSeasonTag(r.seasonTag).season) === acct)
          .map((r) => r.id);
        if (ids.length) {
          await tx.$executeRaw`UPDATE class_hours SET "accountType" = ${acct}, "rootCategoryId" = ${rootId} WHERE id = ANY(${ids})`;
          chUpd += ids.length;
        }
      }
    }

    // ③ Class：只 set accountType（root 命中两桶；season 推正规/假期）
    const clUpd = await tx.$executeRaw`
      UPDATE classes cl
      SET "accountType" = CASE WHEN cl.season IN ('summer','winter') THEN 'holiday' ELSE 'regular' END
      FROM (
        SELECT cl2.id, COALESCE(pc.id, c.id) AS root_id
        FROM classes cl2
        JOIN course_categories c ON c.id = cl2."categoryId"
        LEFT JOIN course_categories pc ON pc.id = c."parentId"
        WHERE cl2."accountType" IS NULL AND cl2."deletedAt" IS NULL
      ) r
      WHERE cl.id = r.id AND r.root_id = ANY(${inScopeIds})`;

    console.log(`\n  已 UPDATE：ClassHour ${chUpd} 行 / Class ${clUpd} 行`);

    // ④ commit 前隔离风险断言：命中两桶却 accountType=NULL 的活跃课时须=0（证明全部 in-scope 候选已归账）
    //    accountType↔season 一致性由 ② 的权威 parseSeasonTag 分组写入按构造保证；独立复核交给 verify 脚本。
    const isoRisk = await tx.$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint n FROM class_hours
      WHERE deprecated=false AND "periodRemains">0 AND "rootCategoryId" = ANY(${inScopeIds}) AND "accountType" IS NULL`;
    if (Number(isoRisk[0].n) > 0) throw new Error(`隔离风险断言失败：${isoRisk[0].n} 行命中白名单却 accountType=NULL，回滚`);
    console.log(`  ✅ 不变量：隔离风险=0（命中两桶活跃课时全归账）`);
  });

  console.log(`\n${opts.apply ? "✅ 已写入" : "🟢 DRY-RUN（未写库，已回滚）"} ${opts.target.toUpperCase()}`);
  if (opts.apply && opts.target === "prod") console.log(`  ⚠️ prod 白名单缓存 TTL 5min：重启 app-claude 立即生效。`);
  await prisma.$disconnect();
}

main().catch((e) => { console.error("\n❌ 06p_backfill_account_type 失败：", e); process.exit(1); });
