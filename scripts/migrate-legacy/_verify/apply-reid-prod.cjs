// prod re-id 真跑：事务内 seedCatalog（re-id 收敛 + upsert），正常提交。
// 在 prod 容器 /app 下跑：docker exec app-claude node /app/apply-reid-prod.cjs
// 用 DIRECT_URL(superuser) 绕 RLS。前置已验证：FK 全 CASCADE + dry-run 全绿 + 已 pg_dump 备份。
const { PrismaClient } = require("@prisma/client");
const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
const p = new PrismaClient({ datasources: { db: { url } } });
const { seedCatalog } = require("/app/prisma/seed-data/index.cjs");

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
  console.log("=== APPLY re-id（事务提交，真改库）===");
  const before = await snapshot(p);
  console.log("【执行前】", JSON.stringify(before));

  await p.$transaction(async (tx) => {
    await seedCatalog(tx);
    const mid = await snapshot(tx);
    // 事务内硬断言：不满足直接 throw → 整个事务回滚，绝不留半成品
    const ok =
      mid.pol === before.pol && mid.cou === before.cou &&
      mid.cat === before.cat && mid.sku === before.sku &&
      mid.seedPol === 11 && mid.seedCou === 2 && mid.seedCat === 4 && mid.seedSku === 18;
    if (!ok) throw new Error("断言失败，事务回滚：" + JSON.stringify(mid));
    console.log("✅ 事务内断言通过，准备提交:", JSON.stringify(mid));
  }, { maxWait: 10000, timeout: 120000 });

  // 提交后独立复查（新连接视角）
  const after = await snapshot(p);
  const committed =
    after.seedPol === 11 && after.seedCou === 2 && after.seedCat === 4 && after.seedSku === 18 &&
    after.pol === before.pol && after.cou === before.cou && after.cat === before.cat && after.sku === before.sku;
  console.log("【提交后复查】", JSON.stringify(after));
  console.log(committed
    ? "✅✅ re-id 已落库：seed-id 全到位（政策11/课程2/分类4/SKU18），总数不变（无翻倍）"
    : "❌ 提交后状态异常！需人工检查 + 考虑从备份恢复");
  process.exitCode = committed ? 0 : 1;
}
main().catch((e) => { console.error("FATAL:", e.message); process.exitCode = 1; }).finally(() => p.$disconnect());
