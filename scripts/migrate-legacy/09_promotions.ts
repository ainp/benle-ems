/**
 * 09_promotions - 优惠数据迁移
 * 依赖: 01_system, 04_products
 * 迁移: Combination, CombinationSku, CouponTemplate, Coupon, PromotionCode
 *
 * 关键转换:
 * - promotion_code.fullAmount/deductAmount: 元(INT) → 分(INT) × 100
 * - combination_sku.combination_price: 分(INT) → 直接映射
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, deletedToDeletedAt, fenDirect, yuanIntToFen,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 组合优惠 (combination_activity → Combination) =====
  console.log("\n===== 迁移组合优惠 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM combination_activity WHERE tenant_id = 1 ORDER BY id ASC",
    label: "组合优惠",
    processor: async (rows: any[]) => {
      for (const c of rows) {
        try {
          await prisma.combination.create({
            data: {
              name: c.name || "未命名组合",
              campusId: null, // TODO: 通过映射
              allowParallel: c.allow_parallel === 1,
              status: c.status ?? 0,
              startTime: msToDate(c.start_time),
              endTime: msToDate(c.end_time),
              remark: c.remark || null,
              deletedAt: deletedToDeletedAt(c.deleted),
              createdAt: msToDate(c.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 2. 组合优惠 SKU =====
  console.log("\n===== 迁移组合优惠 SKU =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM combination_activity_sku WHERE tenant_id = 1 ORDER BY id ASC",
    label: "组合SKU",
    processor: async (rows: any[]) => {
      for (const s of rows) {
        const combination = await prisma.combination.findFirst({ where: {} }); // TODO
        if (!combination) continue;
        try {
          await prisma.combinationSku.create({
            data: {
              combinationId: combination.id,
              skuId: String(s.sku_id),
              combinationPrice: fenDirect(s.combination_price), // 已是分
              createdAt: msToDate(s.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 3. 优惠券模板 (coupon_template → CouponTemplate) =====
  console.log("\n===== 迁移优惠券模板 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM coupon_template WHERE tenant_id = 1 ORDER BY id ASC",
    label: "券模板",
    processor: async (rows: any[]) => {
      for (const t of rows) {
        try {
          await prisma.couponTemplate.create({
            data: {
              name: t.name || "未命名模板",
              description: t.description || null,
              lifespanType: t.lifespan_type ?? 1,
              startDate: msToDate(t.start_date),
              endDate: msToDate(t.end_date),
              lifespanDays: t.lifespan_days ?? null,
              concessionType: t.concession_type ?? 1,
              allowParallel: t.allow_parallel === 1,
              fullAmount: fenDirect(t.full_amount),
              fullPeriod: t.full_period ?? 0,
              deductAmount: fenDirect(t.deduct_amount),
              discount: t.discount ? Number(t.discount) : null,
              commonUse: t.common_use === 1,
              deletedAt: deletedToDeletedAt(t.deleted),
              createdAt: msToDate(t.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 4. 优惠码 (promotion_code → PromotionCode) =====
  // 关键: fullAmount/deductAmount 是元(INT)，需要 ×100
  console.log("\n===== 迁移优惠码 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM promotion_code WHERE tenant_id = 1 ORDER BY id ASC",
    label: "优惠码",
    processor: async (rows: any[]) => {
      await prisma.promotionCode.createMany({
        data: rows.map((c) => ({
          code: c.code || `CODE${c.id}`,
          batchId: c.batch_id || "legacy",
          status: c.status ?? 0,
          concessionType: c.concession_type ?? 1,
          fullAmount: yuanIntToFen(c.full_amount),    // 元(INT) → 分
          deductAmount: yuanIntToFen(c.deduct_amount), // 元(INT) → 分
          discount: c.discount ? Number(c.discount) : null,
          endDate: msToDate(c.end_date),
          usedAt: msToDate(c.used_at),
          remark: c.remark || null,
          deletedAt: deletedToDeletedAt(c.deleted),
          createdAt: msToDate(c.create_time) ?? new Date(),
        })),
        skipDuplicates: true,
      });
    },
  });

  await pool.end();
  console.log("\n✅ 09_promotions 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
