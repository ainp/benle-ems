/**
 * 06n_dual_account_whitelist - 双账户白名单 seed（把【历史】课程品类纳入常规课/假期课账户体系）
 *
 * 背景（plan：tasks/todo_dual_account_migration.md，决策 ①）：
 *   双账户白名单 SystemConfig.dual_account_root_category_ids 原是稳定 seed id
 *   （["seed-cat-en-drama","seed-cat-cn-drama"]）。迁移数据挂在独立的【历史】品类树下，其品类 id 是迁移时
 *   生成的 cuid、dev/prod 各不同 → 白名单不能硬编码这些 id。
 *   故由迁移**自己按品类名解析 id 写入**（按环境正确、幂等），与「迁移拥有自己的真相」一致，不引第二真相源。
 *
 * 做法（决策④ 2026-06-20：英文戏剧/中文戏剧/其他课程三桶全进双账户，周边(63)课时并入其他课程）：
 *   1. 按 DUAL_ACCOUNT_LEGACY_ROOT_NAMES 解析 3 个【历史】顶级品类 id（缺任一 → fail-closed 抛错）。
 *   2. 读现有白名单 → 并集纳入三桶 + 默认 seed，再剔除「不在三桶的【历史】id」（幂等收敛：三桶环境收窄也生效）。
 *   3. parseDualAccountWhitelist 自校验（fail-closed）→ upsert → 重读断言三桶 id 全在 + 无非三桶【历史】残留。
 *
 * 编排：作为 migrate-campus 普通阶段执行（**不可入 PLATFORM_PHASES，否则被默认跳过 → 白名单静默不 seed**）。
 *   写无 idmap、幂等：每次校区迁移都重 seed 同一全局白名单（读现值→并集→回写），多跑无害。
 *   依赖 06_products（【历史】品类需先存在）；prod 正常迁移 06_products 被平台跳过但 idmap 已落库，dep 仍满足。
 *
 *   npx tsx scripts/migrate-legacy/06n_dual_account_whitelist.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06n_dual_account_whitelist.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/06n_dual_account_whitelist.ts --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, ensureProdBackup, runInTx,
} from "./lib/etl";
import { DUAL_ACCOUNT_LEGACY_ROOT_NAMES } from "./lib/course-fallback";
import {
  DUAL_ACCOUNT_WHITELIST_KEY,
  DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS,
  parseDualAccountWhitelist,
} from "../../src/lib/account-type-constants";

async function main() {
  const opts = parseEtlOptions("06n_dual_account_whitelist");
  banner(opts);
  ensureProdBackup(opts);

  const prisma = getPrisma(opts);

  // 1. 按品类名解析 3 个【历史】顶级品类 id（fail-closed：缺任一即拒绝，绝不写半套白名单）
  const cats = await prisma.courseCategory.findMany({
    where: { name: { in: [...DUAL_ACCOUNT_LEGACY_ROOT_NAMES] }, parentId: null },
    select: { id: true, name: true },
  });
  const missing = DUAL_ACCOUNT_LEGACY_ROOT_NAMES.filter((n) => !cats.some((c) => c.name === n));
  if (missing.length) {
    throw new Error(`双账户【历史】顶级品类缺失：${missing.join("、")}（06_products 未跑或品类名变更）—— fail-closed 拒绝 seed 白名单`);
  }
  const legacyIds = cats.map((c) => c.id);
  console.log(`\n  解析到【历史】顶级品类 ${cats.length} 个：`);
  for (const c of cats) console.log(`    ${c.name} → ${c.id}`);

  // 1b. 查全部【历史】顶级品类，算出「不在三桶范围」的旧【历史】id —— 用于从白名单剔除。
  //   Codex stop-review：白名单 seed 原是纯并集（只增不减）。决策③从三桶收窄到两桶后，已跑过三桶
  //   的环境（白名单残留「【历史】其他课程」id）重跑两桶 06n，并集仍保留旧 id → 收窄不生效、其他课程
  //   继续被当双账户品类。故显式剔除「【历史】顶级品类中不在两桶的 id」，实现幂等收敛（无论从三桶/
  //   两桶/空状态跑，都收敛到正确目标桶集（现三桶））。只剔【历史】非两桶 id：seed-cat-*（现行体系、无【历史】前缀）
  //   与手动加的非【历史】id 一律不动。
  const allLegacyRoots = await prisma.courseCategory.findMany({
    where: { name: { startsWith: "【历史】" }, parentId: null },
    select: { id: true },
  });
  const legacyToExclude = allLegacyRoots.map((c) => c.id).filter((id) => !legacyIds.includes(id));

  // 2. 读现有白名单（缺则用代码默认 seed id）→ 并集纳入三桶 + 默认 seed，再剔除非三桶【历史】id（收窄收敛）
  const existing = await prisma.systemConfig.findUnique({
    where: { key: DUAL_ACCOUNT_WHITELIST_KEY },
    select: { value: true },
  });
  const base = existing?.value == null
    ? [...DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS]
    : parseDualAccountWhitelist(existing.value);
  const merged = [...new Set([...base, ...legacyIds, ...DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS])]
    .filter((id) => !legacyToExclude.includes(id));
  const value = JSON.stringify(merged);

  // 3. 写入前自校验（fail-closed）
  parseDualAccountWhitelist(value);
  console.log(`\n  白名单合并：现有 ${base.length} 项 ∪ 三桶 ${legacyIds.length} 项 − 非三桶【历史】 ${legacyToExclude.length} 项 → ${merged.length} 项`);
  if (legacyToExclude.length) console.log(`  剔除的旧【历史】id（不在三桶/收窄）：${legacyToExclude.join("、")}`);
  console.log(`  写入值：${value}`);

  await runInTx(prisma, opts, async (tx) => {
    await tx.systemConfig.upsert({
      where: { key: DUAL_ACCOUNT_WHITELIST_KEY },
      create: {
        key: DUAL_ACCOUNT_WHITELIST_KEY,
        value,
        description: "双账户（常规课/假期课）现行体系顶级品类白名单。命中此名单的课程下单/建班/扣课时走 (rootCategory, accountType) 账户模型。由 06n 迁移脚本按【历史】品类名解析 seed。",
      },
      update: { value },
    });

    // commit 前重读断言：3 个【历史】id 全在白名单（dry-run 在 tx 内读自己的写，apply commit 前兜底）
    const after = await tx.systemConfig.findUnique({
      where: { key: DUAL_ACCOUNT_WHITELIST_KEY },
      select: { value: true },
    });
    const ids = parseDualAccountWhitelist(after!.value);
    const notIn = legacyIds.filter((id) => !ids.includes(id));
    if (notIn.length) throw new Error(`断言失败：白名单缺【历史】三桶 id ${notIn.join("、")}，回滚`);
    const leaked = legacyToExclude.filter((id) => ids.includes(id));
    if (leaked.length) throw new Error(`断言失败：白名单残留非三桶【历史】id ${leaked.join("、")}（收窄未生效），回滚`);
    console.log(`  ✅ 断言：白名单含三桶 ${legacyIds.length} 个【历史】id、无非三桶【历史】残留（${merged.length} 项）`);
  });

  console.log(`\n${opts.apply ? "✅ 已写入" : "🟢 DRY-RUN（未写库）"} 白名单 ${DUAL_ACCOUNT_WHITELIST_KEY}`);
  console.log(`  ⚠️ 应用进程白名单缓存 TTL 5min：prod 写入后等 5min 自然刷新或重启 app 容器立即生效。`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error("\n❌ 06n_dual_account_whitelist 失败：", e);
  process.exit(1);
});
