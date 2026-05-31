// prod re-id DRY-RUN：事务内跑 seedCatalog 预览 re-id 效果，最后强制 rollback 绝不落库。
// 在 prod 容器 /app 下跑：docker exec app-claude node /app/dryrun-reid-prod.cjs
// 用 DIRECT_URL(superuser) 绕 RLS。
const { PrismaClient } = require("@prisma/client");
const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
const p = new PrismaClient({ datasources: { db: { url } } });
const { seedCatalog } = require("/app/prisma/seed-data/index.cjs");
const isSeed = (id) => typeof id === "string" && id.startsWith("seed-");

async function snapshot(c) {
  const [pol, cou, cat, sku] = await Promise.all([
    c.discountPolicy.count(), c.course.count(), c.courseCategory.count(), c.courseSku.count(),
  ]);
  const seedPol = await c.discountPolicy.count({ where: { id: { startsWith: "seed-" } } });
  const seedCou = await c.course.count({ where: { id: { startsWith: "seed-" } } });
  const seedCat = await c.courseCategory.count({ where: { id: { startsWith: "seed-" } } });
  const seedSku = await c.courseSku.count({ where: { id: { startsWith: "seed-" } } });
  return { pol, cou, cat, sku, seedPol, seedCou, seedCat, seedSku };
}

async function main() {
  console.log("=== DRY-RUN 开始（事务内执行，结束 rollback）===");
  const before = await snapshot(p);
  console.log("【事务前】总数:", JSON.stringify(before));

  let after = null;
  try {
    await p.$transaction(async (tx) => {
      console.log("--- 事务内 seedCatalog（re-id + upsert）---");
      await seedCatalog(tx);
      after = await snapshot(tx);
      console.log("【事务内 seedCatalog 后】总数:", JSON.stringify(after));
      // 核心断言（事务内）：总数不变（不翻倍），seed-id 已就位
      const ok =
        after.pol === before.pol && after.cou === before.cou &&
        after.cat === before.cat && after.sku === before.sku &&
        after.seedPol === 11 && after.seedCou === 2 && after.seedCat === 4 && after.seedSku === 18;
      console.log(ok ? "✅ 事务内断言通过：总数不变 + seed-id 全到位（政策11/课程2/分类4/SKU18）"
                     : "❌ 事务内断言失败！看上面数字");
      throw new Error("ROLLBACK_DRYRUN"); // 强制回滚，绝不落库
    }, { maxWait: 10000, timeout: 120000 });
  } catch (e) {
    if (e.message === "ROLLBACK_DRYRUN") {
      console.log("↩️  事务已 rollback（预期，dry-run 不落库）");
    } else {
      console.error("⚠️ 非预期异常（dry-run 中断）:", e.message);
      throw e;
    }
  }

  // 复查：证明 rollback 干净（库回到事务前状态）
  const restored = await snapshot(p);
  const clean =
    restored.pol === before.pol && restored.seedPol === before.seedPol &&
    restored.cou === before.cou && restored.seedCou === before.seedCou &&
    restored.cat === before.cat && restored.seedCat === before.seedCat &&
    restored.sku === before.sku && restored.seedSku === before.seedSku;
  console.log("【rollback 后复查】总数:", JSON.stringify(restored));
  console.log(clean ? "✅ rollback 干净：库已回到事务前（seed-id 仍为 0，未落库）"
                    : "❌ rollback 后状态异常！需人工检查");
  console.log("=== DRY-RUN 结束 ===");
}
main().catch((e) => { console.error("FATAL:", e.message); process.exit(1); }).finally(() => p.$disconnect());
