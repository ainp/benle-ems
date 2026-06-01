/**
 * 00n_verify_legit_resume.ts — 验证 05_orders 守卫【不误伤】合法崩溃续跑（Codex 第八轮）
 *
 * 合法崩溃窗口续跑（batch commit 后 idmap.save 前崩）续跑的单正是刚迁的 status=10 单，其
 * period.textbookRevenueRecognized 被本脚本预设为 true（newStatus>=10 && textbookPaid>0）。
 * 第七轮守卫若把 textbookRevenueRecognized 纳入「运营态」会误杀它。第八轮已移除该条件。
 *
 * 本验证：挑 class_hours==0 的已迁单，把某 period 造成「recognized=true 但 consumedHours=0/classId=null」
 * （= 合法迁移态），同删 order+orderItem idmap entries（过反向自洽校验、order 进 pending 走到守卫），
 * 跑 05_orders dry-run → 期望守卫【不】触发、正常重建、dry-run 完成（退出码 0、无「下游运营态」错）。
 * 跑完无条件还原 period 原值 + idmap。--dept=113 dry-run 不写库，写仅一行且立即回滚。
 */
import "dotenv/config";
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import { readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";

const IDMAP = "scripts/migrate-legacy/_idmap/05_orders.dev.d113.json";
const BAK = IDMAP + ".legittest_bak";

(async () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  const idmap = JSON.parse(readFileSync(IDMAP, "utf8")) as {
    order: Record<string, string>;
    orderItem: Record<string, string>;
  };
  const new2legacyOrder = new Map<string, string>();
  for (const [lg, nw] of Object.entries(idmap.order)) new2legacyOrder.set(nw, lg);
  const new2legacyItem = new Map<string, string>();
  for (const [lg, nw] of Object.entries(idmap.orderItem)) new2legacyItem.set(nw, lg);

  // class_hours==0 + 有 period 的已迁单
  const cand = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT o.id FROM orders o
       JOIN order_items i ON i."orderId"=o.id
       JOIN order_item_periods p ON p."orderItemId"=i.id
      WHERE NOT EXISTS (SELECT 1 FROM class_hours ch WHERE ch."orderId"=o.id)
        AND o.id = ANY($1::text[])
      GROUP BY o.id HAVING COUNT(p.id) > 0 LIMIT 1`,
    Object.values(idmap.order),
  );
  if (!cand.length) { console.error("ERR 找不到 class_hours==0 的已迁 order"); process.exit(1); }
  const newOrderId = cand[0].id;
  const legacyOrderId = new2legacyOrder.get(newOrderId)!;

  const its = await prisma.orderItem.findMany({ where: { orderId: newOrderId }, select: { id: true } });
  const newItemIds = its.map((r) => r.id);
  const legacyItemIds = newItemIds.map((nw) => new2legacyItem.get(nw)).filter(Boolean) as string[];
  const period = await prisma.orderItemPeriod.findFirst({
    where: { orderItemId: { in: newItemIds } },
    select: { id: true, textbookRevenueRecognized: true, consumedHours: true, classId: true, refundedAt: true },
  });
  if (!period) { console.error("ERR 该 order 无 period"); process.exit(1); }
  console.log(`目标 order new=${newOrderId} legacy=${legacyOrderId} | period=${period.id} ` +
    `原态 recognized=${period.textbookRevenueRecognized} consumed=${period.consumedHours} classId=${period.classId} refundedAt=${period.refundedAt}`);
  // 前提：必须是纯迁移态（否则本测无法隔离 textbookRevenueRecognized）
  if (period.consumedHours !== 0 || period.classId !== null || period.refundedAt !== null) {
    console.error("ERR 该 period 已有其它运营态，换一单"); process.exit(1);
  }

  let restored = false;
  const restore = async () => {
    if (restored) return; restored = true;
    await prisma.orderItemPeriod.update({ where: { id: period.id }, data: { textbookRevenueRecognized: period.textbookRevenueRecognized } });
    copyFileSync(BAK, IDMAP); rmSync(BAK);
    console.log(`✅ 已还原：recognized=${period.textbookRevenueRecognized} + idmap 从备份恢复`);
  };

  try {
    // 造合法迁移态：recognized=true（其余仍 0/null）
    await prisma.orderItemPeriod.update({ where: { id: period.id }, data: { textbookRevenueRecognized: true } });
    copyFileSync(IDMAP, BAK);
    delete idmap.order[legacyOrderId];
    for (const lg of legacyItemIds) delete idmap.orderItem[lg];
    writeFileSync(IDMAP, JSON.stringify(idmap, null, 2));
    console.log(`已设 recognized=true + 删 idmap: order[${legacyOrderId}] + ${legacyItemIds.length} orderItem`);

    const r = spawnSync("npx", ["tsx", "scripts/migrate-legacy/05_orders.ts", "--dept=113"], { encoding: "utf8" });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    const guardFired = /下游运营态/.test(out);
    const dryDone = /dry-run 完成/.test(out);
    console.log(`\n=== 判定 ===`);
    console.log(`退出码=${r.status}（期望 0）`);
    console.log(`守卫【未】误伤触发：${!guardFired ? "✅" : "❌ 仍被误杀"}`);
    console.log(`dry-run 正常完成（走到重建+回滚）：${dryDone ? "✅" : "❌"}`);
    await restore();
    if (r.status === 0 && !guardFired && dryDone) {
      console.log("\n🎯 第八轮验证通过：recognized=true 的合法续跑单不再被守卫误杀，正常重建");
      process.exit(0);
    }
    console.log("\n❌ 验证未达预期（守卫误伤或未正常完成）"); process.exit(1);
  } catch (e: any) {
    await restore();
    console.error("ERR", e.message); process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
})();
