/**
 * patch_rebuild_dual_account_pool - Layer 2：按订单期权威值重建双账户课时池（2026-06-19）
 *
 * 背景：账户池(ClassHour)迁自旧库 student_class_hour，被「游离钱包清零/缺账户/手工修正」搞乱，
 *   与订单期(OrderItemPeriod)双向背离。用户决策「按订单重建购买，剩余用 delta 保留法」。
 *
 * 口径：
 *   购买 period = Σ periodHours（双账户范围、非退期、订单 status∉{0,30}），按 (orderItem,accountType) 落 ClassHour。
 *   剩余 periodRemains：**delta 保留法**（按 student×root×accountType 组算）：
 *     - 组在旧池存在(legacy_purchased>0)：group_consumed = legacy_purchased − legacy_remaining（保留旧库已消耗）
 *     - 组是新缺账户(legacy_purchased=0)：group_consumed = Σ period.consumedHours（用考勤）
 *     group_remaining = group_purchased − group_consumed（钳 [0, purchased]）。
 *     组内按各期 consumedHours 分摊 group_consumed 到行（和=group_consumed，精确）。
 *   命中同 (orderItemId,accountType) ClassHour → 更新；无 → 新建；其余双账户 ClassHour（游离/退期/取消/重复）→ deprecated。
 *
 * 安全：① prod 有 ClassHourLedger（运营扣课）→ 默认中止，须 --force-ledger。
 *       ② apply 前快照所有双账户 ClassHour 到 _review/ 供回滚。③ 幂等：重跑同目标/同弃用集。
 *
 *   npx tsx scripts/migrate-legacy/patch_rebuild_dual_account_pool.ts                 # dry-run dev
 *   npx tsx scripts/migrate-legacy/patch_rebuild_dual_account_pool.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/patch_rebuild_dual_account_pool.ts --prod --apply  # 写 prod（有 ledger 须加 --force-ledger）
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parseEtlOptions, banner, getPrisma, ensureProdBackup, runInTx } from "./lib/etl";

const REVIEW_DIR = path.join(__dirname, "_review");
const seasonToAcct = (s: string | null): "regular" | "holiday" => (s === "summer" || s === "winter") ? "holiday" : "regular";
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

type Tgt = {
  orderItemId: string; orderId: string; accountType: "regular" | "holiday"; groupKey: string;
  studentId: string; campusId: string | null; organizationId: string; leadId: string | null;
  courseId: string; rootCategoryId: string; seasonTag: string | null;
  hours: number; consumed: number; tuition: number;
  // 计算产出
  remaining?: number;
};

/** 把 group_consumed 按各 target 的 consumedHours 分摊到行（钳到 [0,hours]，残差补到最大 hours 行；和=total）。 */
function distributeConsumed(targets: Tgt[], total: number): Map<Tgt, number> {
  const out = new Map<Tgt, number>();
  const base = targets.map((t) => clamp(t.consumed, 0, t.hours));
  const sumBase = base.reduce((a, b) => a + b, 0);
  const sumHours = targets.reduce((a, t) => a + t.hours, 0) || 1;
  let scaled: number[];
  if (sumBase === total) scaled = base;
  else if (sumBase > 0) scaled = targets.map((t, i) => clamp(Math.round(base[i] * total / sumBase), 0, t.hours));
  else scaled = targets.map((t) => clamp(Math.round(total * t.hours / sumHours), 0, t.hours));
  // 残差补到 hours 最大的行（保证 Σ=total）
  let diff = total - scaled.reduce((a, b) => a + b, 0);
  if (diff !== 0) {
    const order = targets.map((t, i) => i).sort((a, b) => targets[b].hours - targets[a].hours);
    for (const i of order) {
      if (diff === 0) break;
      const room = diff > 0 ? targets[i].hours - scaled[i] : scaled[i];
      const step = Math.sign(diff) * Math.min(Math.abs(diff), room);
      scaled[i] += step; diff -= step;
    }
  }
  targets.forEach((t, i) => out.set(t, scaled[i]));
  return out;
}

async function main() {
  const opts = parseEtlOptions("patch_rebuild_dual_account_pool", { boolFlags: ["--force-ledger"] });
  banner(opts);
  ensureProdBackup(opts);
  const forceLedger = process.argv.includes("--force-ledger");

  const prisma = getPrisma(opts);
  try {
    const ledgerCount = await prisma.classHourLedger.count();
    if (ledgerCount > 0 && !forceLedger) throw new Error(`存在 ${ledgerCount} 条 ClassHourLedger（运营扣课）；重建会与 ledger.balanceAfter 脱钩。确认请加 --force-ledger。`);
    if (ledgerCount > 0) console.warn(`⚠️ --force-ledger：忽略 ${ledgerCount} 条 ledger 继续`);

    const dualRoots = new Set((await prisma.classHour.findMany({
      where: { accountType: { not: null }, rootCategoryId: { not: null } },
      select: { rootCategoryId: true }, distinct: ["rootCategoryId"],
    })).map((r) => r.rootCategoryId as string));
    console.log(`双账户 root: ${dualRoots.size}`);

    // 目标集：非退期 + 订单 status∉{0,30} 的双账户订单期 → (orderItem,accountType) 聚合
    const periods = await prisma.orderItemPeriod.findMany({
      where: { refundedAt: null, orderItem: { order: { status: { notIn: [0, 30] } }, courseId: { not: null } } },
      select: {
        periodHours: true, consumedHours: true, season: true, seasonYear: true, tuition: true,
        orderItem: {
          select: {
            id: true, courseId: true, seasonTag: true,
            course: { select: { categoryId: true, category: { select: { parentId: true } } } },
            order: { select: { id: true, studentId: true, campusId: true, organizationId: true, leadId: true } },
          },
        },
      },
    });
    const targets = new Map<string, Tgt>();
    for (const p of periods) {
      const oi = p.orderItem; if (!oi.course || !oi.order.studentId) continue;
      const root = oi.course.category?.parentId ?? oi.course.categoryId;
      if (!root || !dualRoots.has(root)) continue;
      const at = seasonToAcct(p.season);
      // ClassHour.seasonTag 必须与 accountType round-trip 一致（验证：seasonToAccountType(parseSeasonTag(seasonTag).season)==accountType）。
      // 用本 period 的 season/seasonYear 构造（seasonal=YYYY_season / rolling=YYYY_Y），绝不用 oi.seasonTag——
      // 多季/rolling 订单 oi.seasonTag 常为 null → 新建 holiday 账户 seasonTag 空 → 与 accountType 矛盾（dev 彩排抓出 767 例）。
      const acctSeasonTag = p.season != null
        ? `${p.seasonYear}_${p.season}`
        : (p.seasonYear != null ? `${p.seasonYear}_Y` : (oi.seasonTag ?? null));
      const key = `${oi.id}|${at}`;
      const t = targets.get(key) ?? { orderItemId: oi.id, orderId: oi.order.id, accountType: at, groupKey: `${oi.order.studentId}|${root}|${at}`, studentId: oi.order.studentId, campusId: oi.order.campusId, organizationId: oi.order.organizationId, leadId: oi.order.leadId, courseId: oi.courseId!, rootCategoryId: root, seasonTag: acctSeasonTag, hours: 0, consumed: 0, tuition: 0 };
      t.hours += p.periodHours; t.consumed += p.consumedHours; t.tuition += p.tuition;
      targets.set(key, t);
    }
    console.log(`目标账户(orderItem×accountType): ${targets.size}`);

    // 现有双账户 ClassHour（含游离）→ 旧池 per group + per (orderItem,acct) 复用候选
    const existing = await prisma.classHour.findMany({
      where: { accountType: { not: null } },
      select: { id: true, studentId: true, rootCategoryId: true, orderItemId: true, accountType: true, period: true, periodRemains: true, deprecated: true, orderId: true },
    });
    const legacyPool = new Map<string, { purchased: number; remaining: number }>();
    const byItemAcct = new Map<string, typeof existing>();
    for (const c of existing) {
      if (!c.deprecated) {
        const gk = `${c.studentId}|${c.rootCategoryId}|${c.accountType}`;
        const g = legacyPool.get(gk) ?? { purchased: 0, remaining: 0 };
        g.purchased += c.period; g.remaining += c.periodRemains; legacyPool.set(gk, g);
      }
      if (c.orderItemId) {
        const k = `${c.orderItemId}|${c.accountType}`;
        (byItemAcct.get(k) ?? byItemAcct.set(k, []).get(k)!).push(c);
      }
    }

    // 按 group(student×root×accountType) 聚合：用 08f 写的 season 钱包级 log 真实消耗算剩余（退役 delta 保留法，
    //   plan_classhour_consumption_fix）。group_remaining = Σ购买 − Σlog消耗。
    //   缺失型（消耗把购买吃满≈0 但旧库钱包仍有余额 = 老学员早期订单不在旧库）→ skipGroups：保留旧钱包 ClassHour
    //   运营真值、不重建（订单期 period 装不下 > 购买的钱包余额）。
    const groups = new Map<string, Tgt[]>();
    for (const t of targets.values()) (groups.get(t.groupKey) ?? groups.set(t.groupKey, []).get(t.groupKey)!).push(t);
    const skipGroups = new Set<string>();
    for (const [gk, ts] of groups) {
      const groupPurchased = ts.reduce((s, t) => s + t.hours, 0);
      const periodConsumed = ts.reduce((s, t) => s + t.consumed, 0);  // = Σ consumedHours（08f season钱包级log填满）
      const lp = legacyPool.get(gk);
      const orderRemaining = clamp(groupPurchased - periodConsumed, 0, groupPurchased);
      const walletRemaining = lp ? Math.max(0, lp.remaining) : 0;
      if (orderRemaining < 0.5 && walletRemaining > 0.5) { skipGroups.add(gk); continue; }  // 缺失型 → 保留旧钱包
      const dist = distributeConsumed(ts, clamp(periodConsumed, 0, groupPurchased));
      for (const t of ts) t.remaining = t.hours - (dist.get(t) ?? 0);
    }

    // 规划：复用/新建/弃用（缺失型 skipGroups 跳过重建，其旧钱包 ClassHour 保留不弃用）
    const usedIds = new Set<string>();
    let upCount = 0, crCount = 0;
    for (const t of targets.values()) {
      if (skipGroups.has(t.groupKey)) continue;  // 缺失组：不重建（保留旧钱包）
      const cands = (byItemAcct.get(`${t.orderItemId}|${t.accountType}`) ?? []).filter((c) => !usedIds.has(c.id));
      if (cands.length) { usedIds.add(cands.sort((a, b) => b.period - a.period)[0].id); upCount++; } else crCount++;
    }
    const toDeprecate = existing.filter((c) =>
      !usedIds.has(c.id) && !c.deprecated &&
      !skipGroups.has(`${c.studentId}|${c.rootCategoryId}|${c.accountType}`));  // 缺失组旧钱包 ClassHour 保留

    // 影响面（after = 重建组 target + 缺失组保留的旧钱包 active）
    const beforeActive = existing.filter((c) => !c.deprecated);
    const beforePeriod = beforeActive.reduce((s, c) => s + c.period, 0);
    const beforeRemains = beforeActive.reduce((s, c) => s + c.periodRemains, 0);
    const skipActive = beforeActive.filter((c) => skipGroups.has(`${c.studentId}|${c.rootCategoryId}|${c.accountType}`));
    const rebuilt = [...targets.values()].filter((t) => !skipGroups.has(t.groupKey));
    const afterPeriod = rebuilt.reduce((s, t) => s + t.hours, 0) + skipActive.reduce((s, c) => s + c.period, 0);
    const afterRemains = rebuilt.reduce((s, t) => s + (t.remaining ?? 0), 0) + skipActive.reduce((s, c) => s + c.periodRemains, 0);
    console.log(`\n── 规划 ──`);
    console.log(`复用更新 ${upCount} | 新建 ${crCount} | 弃用 ${toDeprecate.length}（游离 ${toDeprecate.filter((c) => !c.orderId).length}）| 缺失组保留旧钱包 ${skipGroups.size}`);
    console.log(`双账户池 period: ${beforePeriod} → ${afterPeriod}（${afterPeriod - beforePeriod >= 0 ? "+" : ""}${afterPeriod - beforePeriod}）`);
    console.log(`双账户池 periodRemains: ${beforeRemains} → ${afterRemains}（${afterRemains - beforeRemains >= 0 ? "+" : ""}${afterRemains - beforeRemains}）`);

    if (!opts.apply) { console.log("\n🟢 DRY-RUN 结束（未写库）。加 --apply 执行。"); return; }

    if (!fs.existsSync(REVIEW_DIR)) fs.mkdirSync(REVIEW_DIR, { recursive: true });
    const snapFile = path.join(REVIEW_DIR, `rebuild_dual_pool_snapshot.${opts.target}.json`);
    fs.writeFileSync(snapFile, JSON.stringify(existing.map((c) => ({ id: c.id, period: c.period, periodRemains: c.periodRemains, deprecated: c.deprecated })), null, 0));
    console.log(`📸 快照: ${snapFile}（${existing.length} 条，可回滚）`);

    let u = 0, cr = 0, dep = 0;
    await runInTx(prisma, opts, async (tx) => {
      for (const t of targets.values()) {
        if (skipGroups.has(t.groupKey)) continue;  // 缺失组：保留旧钱包 ClassHour，不重建
        const hours = t.hours, remains = t.remaining ?? hours;
        const unitPrice = hours > 0 ? Math.round(t.tuition / hours) : 0;
        const tuitionRemains = hours > 0 ? Math.round(t.tuition * remains / hours) : 0;
        const cands = (byItemAcct.get(`${t.orderItemId}|${t.accountType}`) ?? []).filter((c) => usedIds.has(c.id));
        const pick = cands.sort((a, b) => b.period - a.period)[0];
        if (pick) {
          await tx.classHour.update({ where: { id: pick.id }, data: { period: hours, periodRemains: remains, tuition: t.tuition, tuitionRemains, unitPrice, seasonTag: t.seasonTag, deprecated: false } });
          u++;
        } else {
          await tx.classHour.create({ data: {
            studentId: t.studentId, campusId: t.campusId, organizationId: t.organizationId, leadId: t.leadId,
            orderId: t.orderId, orderItemId: t.orderItemId, courseId: t.courseId, rootCategoryId: t.rootCategoryId,
            accountType: t.accountType, seasonTag: t.seasonTag, periodType: 1,
            period: hours, periodRemains: remains, tuition: t.tuition, tuitionRemains, unitPrice, deprecated: false,
          } });
          cr++;
        }
      }
      for (const c of toDeprecate) { await tx.classHour.update({ where: { id: c.id }, data: { deprecated: true } }); dep++; }
    });
    console.log(`\n🔴 APPLY 完成：更新 ${u} / 新建 ${cr} / 弃用 ${dep}`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌", e.message); process.exit(1); });
