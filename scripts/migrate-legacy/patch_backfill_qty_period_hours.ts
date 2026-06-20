/**
 * patch_backfill_qty_period_hours - 修复「数量 count 漏乘」导致课时/原价少迁（Layer 1，2026-06-19）
 *
 * 背景：旧库 trade_order_item.period(单位课时)/price(单位价) 是「每份」值，count 是份数；
 *   05_orders 旧版只取 num(i.period)/num(i.price) 丢弃 count → 多份订单课时/原价腰斩
 *   （林煜俊 秋季 40课时×2 显示成 40；原价 ¥3898/件 显示成总价）。
 *   05_orders.ts 已修（×count）；本脚本回填存量，产出与「修复后全新迁移」逐字节一致。
 *
 * 权威源：旧库 trade_order_item（不可变）→ 幂等：重跑必算出同一目标值，已正确则 no-op。
 * 映射：稳定签名 `order.no|courseName|skuName|数量`（这些字段迁移忠实复制旧库且本次不改动 →
 *   不像 cuid idmap 会因重迁失效；同签名重复行因 period/price 相同可互换，匹配任意一条即可）。
 * 只 UPDATE：OrderItem.period/originalPrice + OrderItemPeriod.periodHours/tuitionOriginal/tuitionDiscount。
 *   绝不碰 quantity/payPrice/tuition/textbookPaid/consumedHours/classId/season（已正确或属运营态）。
 * 安全：课程项若已被转期/拆期（期数≠1 或任一期 refundedAt 已设）→ 跳过 + 计入人工核验，不clobber运营态。
 *
 *   npx tsx scripts/migrate-legacy/patch_backfill_qty_period_hours.ts                 # dry-run dev
 *   npx tsx scripts/migrate-legacy/patch_backfill_qty_period_hours.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/patch_backfill_qty_period_hours.ts --prod --apply  # 写 prod
 */
import { parseEtlOptions, banner, getPrisma, getLegacyConn, ensureProdBackup, runInTx } from "./lib/etl";

const num = (v: unknown): number => Math.round(Number(v) || 0); // 与 05_orders 同口径
// 稳定签名：复刻 05_orders 的 courseName/skuName 落库公式，保证旧↔新逐字符对齐
const sigKey = (no: string, spuName: string, name: string, count: number) => {
  const courseName = spuName || name || "未知";
  const skuName = name || "";
  return `${no}|${courseName}|${skuName}|${count}`;
};

async function main() {
  const opts = parseEtlOptions("patch_backfill_qty_period_hours");
  banner(opts);
  ensureProdBackup(opts);

  const prisma = getPrisma(opts);
  try {
    // 旧库：count>1 的订单项权威值，按签名建表（同签名 period/price 必相同，覆盖无妨）
    const legacy = await getLegacyConn();
    const [lgRows] = await legacy.query<any[]>(
      `SELECT toi.period, toi.price, toi.count, toi.spu_name, toi.name, tor.no
       FROM trade_order_item toi JOIN trade_order tor ON tor.id = toi.order_id
       WHERE toi.count > 1`);
    await legacy.end();
    const lgBySig = new Map<string, { period: number; price: number; count: number }>();
    for (const r of lgRows) {
      lgBySig.set(sigKey(String(r.no), String(r.spu_name ?? ""), String(r.name ?? ""), Number(r.count) || 1),
        { period: Number(r.period) || 0, price: Number(r.price) || 0, count: Number(r.count) || 1 });
    }
    console.log(`旧库 count>1 订单项: ${lgRows.length}（去重签名 ${lgBySig.size}）`);

    // 新库：quantity>1 的订单项（含期）
    const items = await prisma.orderItem.findMany({
      where: { quantity: { not: 1 } },
      select: {
        id: true, courseId: true, period: true, originalPrice: true, quantity: true, courseName: true, skuName: true,
        order: { select: { no: true } },
        periods: { select: { id: true, seqNo: true, periodHours: true, tuitionOriginal: true, tuitionDiscount: true, tuition: true, textbookOriginalPrice: true, refundedAt: true } },
      },
    });
    console.log(`新库 quantity≠1 订单项: ${items.length}`);

    type ItemUpd = { id: string; period: number; originalPrice: number };
    type PeriodUpd = { id: string; periodHours: number; tuitionOriginal: number; tuitionDiscount: number };
    const itemUpdates: ItemUpd[] = [];
    const periodUpdates: PeriodUpd[] = [];
    let okItem = 0, noLegacy = 0, qtyMismatch = 0, skipOperated = 0, periodOk = 0;
    const skippedSamples: string[] = [];

    for (const it of items) {
      const lg = lgBySig.get(sigKey(it.order?.no ?? "", it.courseName ?? "", it.skuName ?? "", it.quantity));
      if (!lg) { noLegacy++; continue; } // 签名未命中（订单未迁/课程名异常，理论应极少）
      if (lg.count !== it.quantity) { qtyMismatch++; continue; } // 防御：数量不一致不处理

      const targetPeriod = num(lg.period) * lg.count;
      const targetOriginal = num(lg.price) * lg.count;

      if (it.period !== targetPeriod || it.originalPrice !== targetOriginal) {
        itemUpdates.push({ id: it.id, period: targetPeriod, originalPrice: targetOriginal });
      } else okItem++;

      if (!it.courseId) continue; // 商品/虚拟项无期
      // 运营态守卫：正常迁移单项=1 期(seqNo=1)；被转期/拆期(期数≠1) 或任一期已退(refundedAt) → 跳过人工处理
      if (it.periods.length !== 1 || it.periods.some((p) => p.refundedAt)) {
        skipOperated++;
        if (skippedSamples.length < 15) skippedSamples.push(`${it.order?.no} item=${it.id} 期数=${it.periods.length} 退期=${it.periods.some((p) => p.refundedAt)}`);
        continue;
      }
      const p = it.periods[0];
      const targetPeriodHours = targetPeriod;
      const targetTuitionOriginal = Math.max(0, targetOriginal - p.textbookOriginalPrice);
      const targetTuitionDiscount = Math.max(0, targetTuitionOriginal - p.tuition);
      if (p.periodHours !== targetPeriodHours || p.tuitionOriginal !== targetTuitionOriginal || p.tuitionDiscount !== targetTuitionDiscount) {
        periodUpdates.push({ id: p.id, periodHours: targetPeriodHours, tuitionOriginal: targetTuitionOriginal, tuitionDiscount: targetTuitionDiscount });
      } else periodOk++;
    }

    console.log(`\n── 盘点 ──`);
    console.log(`OrderItem 需改 ${itemUpdates.length} | 已正确 ${okItem} | 无旧库映射 ${noLegacy} | 数量不一致跳过 ${qtyMismatch}`);
    console.log(`OrderItemPeriod 需改 ${periodUpdates.length} | 已正确 ${periodOk} | 运营态(转期/拆期/退期)跳过 ${skipOperated}`);
    if (skippedSamples.length) { console.log(`运营态跳过样本:`); for (const s of skippedSamples) console.log(`  · ${s}`); }
    const shortfall = periodUpdates.reduce((s, p) => s + p.periodHours, 0); // 仅供参考（目标值合计）
    console.log(`回填后这些期 periodHours 目标合计 ${shortfall}`);

    if (!opts.apply) { console.log("\n🟢 DRY-RUN 结束（未写库）。加 --apply 执行。"); return; }

    let ui = 0, up = 0;
    await runInTx(prisma, opts, async (tx) => {
      for (const u of itemUpdates) {
        await tx.orderItem.update({ where: { id: u.id }, data: { period: u.period, originalPrice: u.originalPrice } });
        ui++;
      }
      for (const u of periodUpdates) {
        await tx.orderItemPeriod.update({ where: { id: u.id }, data: { periodHours: u.periodHours, tuitionOriginal: u.tuitionOriginal, tuitionDiscount: u.tuitionDiscount } });
        up++;
      }
    });
    console.log(`\n🔴 APPLY 完成：OrderItem ${ui} 条 / OrderItemPeriod ${up} 条`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
