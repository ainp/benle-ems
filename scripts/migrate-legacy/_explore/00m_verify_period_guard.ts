/**
 * 00m_verify_period_guard.ts — 验证 05_orders existingOrder 恢复路径的「period 运营态」下游守卫（Codex 第七轮）
 *
 * 场景：在已迁 dev d113 库上，挑一个 class_hours==0 的 order，给其某 period 造运营态（consumedHours=1），
 * 再把该 order + 其 orderItem 的 idmap entries 全删（让反向自洽校验通过、order 进 pending 走到 migrateOneOrder），
 * 跑 05_orders dry-run → 期望守卫识别「期运营态」并 fail-loud（即便 class_hours==0，旧守卫会漏）。
 * 跑完无条件还原：period.consumedHours 复 0 + idmap 从备份恢复。--list 全程只读 dev，写仅一行且立即回滚。
 */
import "dotenv/config";
import { config } from "dotenv";
config({ path: ".env.development.local" });
import { PrismaClient } from "@prisma/client";
import { readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";

const IDMAP = "scripts/migrate-legacy/_idmap/05_orders.dev.d113.json";
const BAK = IDMAP + ".guardtest_bak";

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

  // 找一个 class_hours==0 且有 period 的已迁 order
  const cand = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT o.id FROM orders o
       JOIN order_items i ON i."orderId"=o.id
       JOIN order_item_periods p ON p."orderItemId"=i.id
      WHERE NOT EXISTS (SELECT 1 FROM class_hours ch WHERE ch."orderId"=o.id)
        AND o.id = ANY($1::text[])
      GROUP BY o.id
      HAVING COUNT(p.id) > 0
      LIMIT 1`,
    Object.values(idmap.order),
  );
  if (!cand.length) { console.error("ERR 找不到 class_hours==0 的已迁 order"); process.exit(1); }
  const newOrderId = cand[0].id;
  const legacyOrderId = new2legacyOrder.get(newOrderId)!;

  // 该 order 的 order_items（取其 legacy item ids）+ 一个 period
  const its = await prisma.order_items?.findMany
    ? await (prisma as any).order_items.findMany({ where: { orderId: newOrderId }, select: { id: true } })
    : await prisma.orderItem.findMany({ where: { orderId: newOrderId }, select: { id: true } });
  const newItemIds: string[] = its.map((r: any) => r.id);
  const legacyItemIds = newItemIds.map((nw) => new2legacyItem.get(nw)).filter(Boolean) as string[];
  const period = await prisma.orderItemPeriod.findFirst({
    where: { orderItemId: { in: newItemIds } },
    select: { id: true, consumedHours: true },
  });
  if (!period) { console.error("ERR 该 order 无 period"); process.exit(1); }

  console.log(`目标 order new=${newOrderId} legacy=${legacyOrderId} | items=${newItemIds.length} legacyItems=${legacyItemIds.length} | period=${period.id}（consumed=${period.consumedHours}）`);

  let restored = false;
  const restore = async () => {
    if (restored) return; restored = true;
    await prisma.orderItemPeriod.update({ where: { id: period.id }, data: { consumedHours: 0 } });
    copyFileSync(BAK, IDMAP); rmSync(BAK);
    console.log("✅ 已还原：period.consumedHours=0 + idmap 从备份恢复");
  };

  try {
    // ① 造运营态：consumedHours 0→1（class_hours 仍 0，旧守卫查不到）
    await prisma.orderItemPeriod.update({ where: { id: period.id }, data: { consumedHours: 1 } });
    // ② 备份 idmap，删 order entry + 其 orderItem entries（让反向自洽校验通过、order 进 pending）
    copyFileSync(IDMAP, BAK);
    delete idmap.order[legacyOrderId];
    for (const lg of legacyItemIds) delete idmap.orderItem[lg];
    writeFileSync(IDMAP, JSON.stringify(idmap, null, 2));
    console.log(`已删 idmap: order[${legacyOrderId}] + ${legacyItemIds.length} 个 orderItem entries`);

    // ③ 跑 05_orders dry-run（不写库；守卫 throw 会 exit 1）
    const r = spawnSync("npx", ["tsx", "scripts/migrate-legacy/05_orders.ts", "--dept=113"], { encoding: "utf8" });
    const out = (r.stdout ?? "") + (r.stderr ?? "");
    const hit = /期运营态/.test(out) && /下游运营态/.test(out);
    const mentionsOrder = out.includes(legacyOrderId);
    console.log(`\n=== 判定 ===`);
    console.log(`退出码=${r.status}（期望非0）`);
    console.log(`命中「期运营态」fail-loud 文案：${hit ? "✅" : "❌"}`);
    console.log(`点名目标 order legacy=${legacyOrderId}：${mentionsOrder ? "✅" : "（未点名，文案含其它单亦可）"}`);
    // 摘录守卫错误行
    const line = out.split("\n").find((l) => /下游运营态/.test(l));
    if (line) console.log(`守卫消息: ${line.trim().slice(0, 200)}`);
    await restore();
    if (r.status !== 0 && hit) { console.log("\n🎯 第七轮守卫验证通过：class_hours==0 但 period 运营态被识别 + fail-loud"); process.exit(0); }
    console.log("\n❌ 验证未达预期"); process.exit(1);
  } catch (e: any) {
    await restore();
    console.error("ERR", e.message); process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
})();
