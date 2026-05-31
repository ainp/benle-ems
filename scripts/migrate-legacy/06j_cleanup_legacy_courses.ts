/**
 * 06j_cleanup_legacy_courses - 清理迁入旧课程，让课程列表只剩在售目录（方案 C 收尾）
 *
 * 课程列表（course-spu.service.ts:41）按 deletedAt:null 过滤、不按 status，
 * 故旧课即使 SKU 全归档(status=0)仍显示在列表。本脚本：
 *   - 迁入 + 零订单引用 → 软删 deletedAt（纯噪音，从列表消失，零历史影响）
 *   - 迁入 + 有订单引用 → status=0 下架（护历史订单选班/报表，不软删；列表可筛掉）
 *   - 用户新建课程（不在 06_products idmap）→ 一律不动
 *
 *   npx tsx scripts/migrate-legacy/06j_cleanup_legacy_courses.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06j_cleanup_legacy_courses.ts --prod          # dry-run prod
 *   npx tsx scripts/migrate-legacy/06j_cleanup_legacy_courses.ts --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, IdMapStore, ensureProdBackup, runInTx,
} from "./lib/etl";

async function main() {
  const opts = parseEtlOptions("06j_cleanup_legacy_courses");
  banner(opts);
  ensureProdBackup(opts);

  const idmap = new IdMapStore(opts.phase, opts.target).load();
  const prd = idmap.loadFrom("06_products");
  const migratedCourseIds = [
    ...Object.values(prd.spu ?? {}),
    ...Object.values(prd.courseGroup ?? {}),
  ] as string[];
  const migratedSet = new Set(migratedCourseIds);
  if (migratedSet.size === 0) throw new Error("缺 06_products 迁入课程 idmap");

  const prisma = getPrisma(opts);
  try {
    await runInTx(prisma, opts, async (tx) => {
      // 迁入课程当前未软删的
      const courses = await tx.course.findMany({
        where: { id: { in: [...migratedSet] }, deletedAt: null },
        select: { id: true, name: true, status: true },
      });
      const toSoftDelete: { id: string; name: string }[] = [];
      const toDeactivate: { id: string; name: string; n: number }[] = [];
      for (const c of courses) {
        const n = await tx.orderItem.count({ where: { courseId: c.id } });
        if (n === 0) toSoftDelete.push({ id: c.id, name: c.name });
        else toDeactivate.push({ id: c.id, name: c.name, n });
      }

      console.log(`\n迁入课程（未软删）: ${courses.length} 门`);
      console.log(`\n📦 软删（零订单噪音课，从列表消失）: ${toSoftDelete.length} 门`);
      for (const c of toSoftDelete) console.log(`   - ${c.name}`);
      console.log(`\n🔒 下架保留（有订单，护历史，列表可筛掉）: ${toDeactivate.length} 门`);
      for (const c of toDeactivate) console.log(`   - ${c.name}（订单项 ${c.n}）`);

      // 执行
      const softIds = toSoftDelete.map((c) => c.id);
      const deacIds = toDeactivate.map((c) => c.id);
      if (softIds.length) await tx.course.updateMany({ where: { id: { in: softIds } }, data: { deletedAt: new Date(), status: 0 } });
      if (deacIds.length) await tx.course.updateMany({ where: { id: { in: deacIds } }, data: { status: 0 } });

      // ---- 门禁 ----
      // 1. 软删的课必须零订单（绝不软删有历史订单的课）
      for (const c of toSoftDelete) {
        const n = await tx.orderItem.count({ where: { courseId: c.id } });
        if (n !== 0) throw new Error(`门禁失败：软删课「${c.name}」竟有 ${n} 个订单项，回滚`);
      }
      // 2. 新建课程未被波及（仍 deletedAt:null + status 不变）
      const survivors = await tx.course.findMany({
        where: { deletedAt: null }, select: { id: true, name: true, status: true },
      });
      const newAlive = survivors.filter((c) => !migratedSet.has(c.id));
      console.log(`\n清理后列表可见课程: ${survivors.length} 门（新建 ${newAlive.length} 门 + 有订单旧课 ${toDeactivate.length} 门）`);
      for (const c of survivors) console.log(`   ${migratedSet.has(c.id) ? "[旧·下架]" : "[★新建]"} status${c.status} 「${c.name}」`);
      // 新建课必须全部存活且未被软删
      for (const c of newAlive) {
        if (migratedSet.has(c.id)) throw new Error(`门禁失败：新建课误判为迁入`);
      }
      if (newAlive.length < 2) throw new Error(`门禁失败：新建课应 ≥2 门，实际 ${newAlive.length}（误删？回滚）`);
    });

    if (opts.apply) console.log(`\n✅ 已清理 ${opts.target}（软删零订单噪音课 + 下架有订单旧课，新建课不动，可逆）`);
    else console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 清理失败:", e.message); process.exit(1); });
