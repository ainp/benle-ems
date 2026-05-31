/**
 * 06d_archive_legacy_skus - 归档迁入的旧课程 SKU（方案 C Part 1）
 *
 * 背景：06_products 把旧芋道「课程×年×季×课时档」笛卡尔展开一对一硬迁成 342 个 CourseSku，
 *   全部单期（seqNo=1）、教材费 0、历史年季噪音，无法承载新系统「季节班+全年班多期组合」设计。
 *   方案 C：把迁入 SKU 全部下架归档，让位于用户在 UI 手工建的干净在售规格。
 *
 * 安全性：
 *   - 仅 status=0（下架）——下单/排课选课入口只带 status=1（course-spu.service.ts:210-215），
 *     归档后旧 SKU 从新建订单消失，但【不删除】。
 *   - OrderItem.courseId/skuId 是外键指针，业务数据全是下单快照 → 归档不影响历史订单显示/金额。
 *   - 被订单引用的 SKU 保留指针；可逆（UI 可改回 status=1）。
 *   - 只动 06_products idmap 里的迁入 SKU，绝不碰用户手工新建的规格。
 *
 *   npx tsx scripts/migrate-legacy/06d_archive_legacy_skus.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06d_archive_legacy_skus.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/06d_archive_legacy_skus.ts --prod --apply  # 写 prod（先开隧道+设 PROD_DIRECT_URL）
 */
import {
  parseEtlOptions, banner, getPrisma, IdMapStore, ensureProdBackup, runInTx,
} from "./lib/etl";

async function main() {
  const opts = parseEtlOptions("06d_archive_legacy_skus");
  banner(opts);
  ensureProdBackup(opts); // 仅 prod+apply 强制 pg_dump

  const idmap = new IdMapStore(opts.phase, opts.target).load();
  const prd = idmap.loadFrom("06_products");
  const skuIds = Object.values(prd.sku ?? {}) as string[];
  if (skuIds.length === 0) throw new Error("缺 06_products 的 sku idmap，请先 apply 06_products");

  console.log(`\n待归档 CourseSku: ${skuIds.length} 个（来自 06_products idmap.sku）`);

  const prisma = getPrisma(opts);
  try {
    await runInTx(prisma, opts, async (tx) => {
      // ---- 归档前画像 ----
      const onBefore = await tx.courseSku.count({ where: { id: { in: skuIds }, status: 1 } });
      const refRows = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT COUNT(DISTINCT "skuId")::int n FROM order_items WHERE "skuId" = ANY($1::text[])`, skuIds,
      );
      const refN = Number(refRows[0].n);
      console.log(`  归档前 status=1（上架）: ${onBefore} 个`);
      console.log(`  其中被订单引用: ${refN} 个（下架不影响——历史订单是快照；外键指针保留）`);

      // ---- 归档：status=0 ----
      const res = await tx.courseSku.updateMany({ where: { id: { in: skuIds } }, data: { status: 0 } });
      console.log(`  → updateMany status=0: ${res.count} 个`);

      // ---- 门禁 1：迁入 SKU 全部 status=0（无残留上架）----
      const stillOn = await tx.courseSku.count({ where: { id: { in: skuIds }, status: 1 } });
      if (stillOn !== 0) throw new Error(`归档门禁失败：仍有 ${stillOn} 个迁入 SKU status=1，事务回滚`);

      // ---- 门禁 2：完整性——仅下架不删除，被引用 SKU 不丢失 ----
      const survive = await tx.courseSku.count({ where: { id: { in: skuIds } } });
      if (survive !== skuIds.length) {
        throw new Error(`完整性门禁失败：迁入 SKU 应仍存 ${skuIds.length}，实际 ${survive}（误删？事务回滚）`);
      }

      console.log(`   ✅ 归档门禁：迁入 SKU 全部 status=0（${res.count} 个）`);
      console.log(`   ✅ 完整性门禁：${survive}/${skuIds.length} 个 SKU 仍存在（外键安全，可逆）`);
    });

    if (opts.apply) {
      console.log(`\n✅ 已归档 ${opts.target}：${skuIds.length} 个迁入 SKU status=0（可逆，UI 可改回）`);
      console.log(`   下一步：在「系统设置→课程管理」按 tasks/plan_product_remigration.md 模板建在售规格。`);
    } else {
      console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 归档失败:", e.message); process.exit(1); });
