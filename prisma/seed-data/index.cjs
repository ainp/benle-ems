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

/**
 * 幂等装载课程目录种子（语义固定 id，可重复执行不产生重复行）。
 *
 * ⚠️ 原子性（Codex stop-time review）：三个 loader 内含 re-id（UPDATE 主键 + DB cascade 迁子表 FK）
 *   与 upsert，必须全程在**同一事务**里——否则中途失败（网络抖动 / 约束冲突 / 进程被杀）会让库停在
 *   「部分 re-id + 部分 upsert」的不一致中间态。包一层交互式事务 → 全成功才提交，任一步抛错整体回滚，
 *   prod 永不落到半迁移态。reconcile 的「需人工介入」抛错同样触发整体回滚，更干净。
 *   交互式事务默认 5s 超时，本批 ~120 条顺序读写偏多，显式放宽 timeout/maxWait。
 *
 * 入参必须是顶层 PrismaClient（具备 $transaction），不可在已有事务内再调本函数（Prisma 不支持嵌套交互事务）。
 * @param {import("@prisma/client").PrismaClient} prisma
 */
async function seedCatalog(prisma) {
  console.log("→ 装载课程目录种子（seed-data，单事务原子）...");
  await prisma.$transaction(
    async (tx) => {
      await loadDiscountPolicies(tx); // 1) 先政策（被 SKU 引用）
      await loadCourseCatalog(tx);    // 2) 课程/SKU/期模板（引用续费政策）
      await loadSystemConfigs(tx);    // 3) 系统配置
    },
    { maxWait: 20000, timeout: 120000 }
  );
  console.log("✓ 课程目录种子装载完成");
}

module.exports = { seedCatalog };
