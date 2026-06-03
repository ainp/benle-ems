// prisma/seed-data/index.cjs
// 种子目录编排入口：按依赖顺序幂等装载「课程目录 + 优惠政策 + 系统配置」。
//
// 单一真相源：dev seed.ts(tsx) 与 prod seed-prod.cjs(node) 共同 require 本入口。
//   dev:  const { seedCatalog } = require("./seed-data/index.cjs"); await seedCatalog(prisma);
//   prod: 同上（seed-prod.cjs 内）
//
// 依赖顺序（务必保持）：
//   1) 优惠政策 —— 续费政策 id 被 SKU.renewalDiscountPolicyId 引用（FK onDelete:Restrict）
//   2) 课程目录 —— SKU 引用上一步的续费政策 id
//   3) 系统配置 —— 独立，放最后

const { loadDiscountPolicies } = require("./discount-policies.cjs");
const { loadCourseCatalog } = require("./course-catalog.cjs");
const { loadSystemConfigs } = require("./system-configs.cjs");

// 三个 loader 的顺序装载（依赖序：政策→课程→配置）。被下面两种调用路径共用。
async function runLoaders(tx, opts = {}) {
  await loadDiscountPolicies(tx); // 1) 先政策（被 SKU 引用）
  // 课程目录：灌手建 18 SKU 双课程体系（活跃在售目录，固定 seed-* id 幂等 upsert）。
  // 修正(2026-06-02)：原 #227 误把手建 catalog 当「占位」并 skipCourseCatalog 不灌——它是真实在售目录。
  //   迁移 06_products 的旧库 catalog 走自己的 cuid，迁移末尾整体下架+【历史】前缀，与此活跃目录各自独立不冲突。
  //   loadCourseCatalog 已移除 reconcile-by-name（曾劫持迁移同名 cuid 行 = #227 所谓"冲突"的真根因），纯 id upsert 永不互撞。
  //   skipCourseCatalog 参数保留向后兼容，现无调用方传 true。
  if (!opts.skipCourseCatalog) await loadCourseCatalog(tx); // 2) 课程/SKU/期模板（引用续费政策）
  await loadSystemConfigs(tx);    // 3) 系统配置
}

/**
 * 幂等装载课程目录种子（语义固定 id，可重复执行不产生重复行）。
 *
 * ⚠️ 原子性（Codex stop-time review）：三个 loader 内含 re-id（UPDATE 主键 + DB cascade 迁子表 FK）
 *   与 upsert，必须全程在**同一事务**里——否则中途失败（网络抖动 / 约束冲突 / 进程被杀）会让库停在
 *   「部分 re-id + 部分 upsert」的不一致中间态。全成功才提交，任一步抛错整体回滚（含 reconcile
 *   「需人工介入」），prod 永不落到半迁移态。
 *
 * ♻️ 可重入（Codex stop-time review 第二轮）：入参既可是顶层 PrismaClient，也可是已有事务委托 tx。
 *   - 顶层 PrismaClient（暴露 $transaction）→ 自开一层交互式事务保证原子；
 *   - 事务委托 tx（无 $transaction）→ 直接复用外层事务装载，**不嵌套**（Prisma 不支持嵌套交互事务，
 *     盲目自开会抛 `tx.$transaction is not a function`）。
 *   这样无论调用方在不在事务里，seedCatalog 都安全；想把它纳入更大事务的脚本（如 re-id 一次性工具）
 *   可直接 `prisma.$transaction(tx => seedCatalog(tx))`，原子边界交给外层。
 *   交互式事务默认 5s 超时，本批 ~120 条顺序读写偏多，自开时显式放宽 timeout/maxWait。
 *
 * @param {import("@prisma/client").PrismaClient | import("@prisma/client").Prisma.TransactionClient} client
 */
async function seedCatalog(client, opts = {}) {
  if (typeof client.$transaction === "function") {
    // 顶层 client：自开事务（原子边界由本函数负责）
    console.log("→ 装载课程目录种子（seed-data，单事务原子）...");
    await client.$transaction((tx) => runLoaders(tx, opts), { maxWait: 20000, timeout: 120000 });
  } else {
    // 已在外层事务内：复用 tx，原子边界由外层负责（避免嵌套交互事务）
    console.log("→ 装载课程目录种子（seed-data，复用外层事务）...");
    await runLoaders(client, opts);
  }
  console.log("✓ 课程目录种子装载完成");
}

module.exports = { seedCatalog };
