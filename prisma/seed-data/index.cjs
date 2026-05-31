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
 * @param {import("@prisma/client").PrismaClient} prisma
 */
async function seedCatalog(prisma) {
  console.log("→ 装载课程目录种子（seed-data）...");
  await loadDiscountPolicies(prisma); // 1) 先政策（被 SKU 引用）
  await loadCourseCatalog(prisma);    // 2) 课程/SKU/期模板（引用续费政策）
  await loadSystemConfigs(prisma);    // 3) 系统配置
  console.log("✓ 课程目录种子装载完成");
}

module.exports = { seedCatalog };
