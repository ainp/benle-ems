/**
 * 06k_normalize_softdeleted_status - 软删课 status 一致性整洁化（一次性收尾）
 *
 * 背景：武汉全链重跑【旧版】06_products 时 update 写回了 status，把 24 门【已软删】
 *   迁入课的 status 翻成 1（lessons #217）。软删课在列表/业务里本就不可见、SKU 全归档，
 *   status 字段对其无作用，但残留 status=1 是数据不一致。本脚本把【软删课】status 归 0。
 *
 * 语义：deletedAt IS NOT NULL ⇒ status 必须 0。对【存活课】（含用户手建课）零触碰。
 * 幂等、可逆、自带门禁、apply 自动 pg_dump。改后 06_products 重跑不会再翻（历史遗留组 update 不写 status）。
 *
 *   npx tsx scripts/migrate-legacy/06k_normalize_softdeleted_status.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06k_normalize_softdeleted_status.ts --prod          # dry-run prod
 *   npx tsx scripts/migrate-legacy/06k_normalize_softdeleted_status.ts --prod --apply  # 写 prod
 */
import { parseEtlOptions, banner, getPrisma, ensureProdBackup, runInTx } from "./lib/etl";

async function main() {
  const opts = parseEtlOptions("06k_normalize_softdeleted_status");
  banner(opts);
  ensureProdBackup(opts);

  const prisma = getPrisma(opts);
  try {
    await runInTx(prisma, opts, async (tx) => {
      // 整洁化前：存活课 status 快照（门禁基线，确保不误伤）
      const aliveBefore = await tx.course.findMany({
        where: { deletedAt: null }, select: { id: true, name: true, status: true },
      });

      // 目标：软删 + status≠0 的课
      const targets = await tx.course.findMany({
        where: { deletedAt: { not: null }, status: { not: 0 } },
        select: { id: true, name: true, status: true },
      });
      console.log(`\n软删课且 status≠0（待归零）: ${targets.length} 门`);
      for (const c of targets) console.log(`   - status${c.status} 「${c.name}」`);

      const ids = targets.map((c) => c.id);
      if (ids.length) await tx.course.updateMany({ where: { id: { in: ids } }, data: { status: 0 } });

      // ---- 门禁 ----
      // 1. 操作后：所有软删课 status 必须全 0
      const stillBad = await tx.course.count({ where: { deletedAt: { not: null }, status: { not: 0 } } });
      if (stillBad > 0) throw new Error(`门禁失败：归零后仍有 ${stillBad} 门软删课 status≠0，回滚`);
      // 2. 存活课零触碰：deletedAt:null 的课数量与每门 status 都不变
      const aliveAfter = await tx.course.findMany({
        where: { deletedAt: null }, select: { id: true, name: true, status: true },
      });
      if (aliveAfter.length !== aliveBefore.length) {
        throw new Error(`门禁失败：存活课数量从 ${aliveBefore.length} 变 ${aliveAfter.length}（误伤软删？回滚）`);
      }
      const beforeMap = new Map(aliveBefore.map((c) => [c.id, c.status]));
      for (const c of aliveAfter) {
        if (beforeMap.get(c.id) !== c.status) {
          throw new Error(`门禁失败：存活课「${c.name}」status 被误改 ${beforeMap.get(c.id)}→${c.status}，回滚`);
        }
      }
      console.log(`\n清理后存活课（列表可见，应原样）: ${aliveAfter.length} 门`);
      for (const c of aliveAfter) console.log(`   status${c.status} 「${c.name}」`);
    });

    if (opts.apply) console.log(`\n✅ 已整洁化 ${opts.target}：软删课 status 归 0，存活课不动（可逆）`);
    else console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 整洁化失败:", e.message); process.exit(1); });
