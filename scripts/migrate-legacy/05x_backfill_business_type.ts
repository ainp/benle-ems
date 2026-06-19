/**
 * 05x_backfill_business_type - 迁移订单业务类型（招新/续费）归位
 *
 * 背景：05_orders 历史写死 `businessType:"new"`，旧系统续费单迁移后全变招新（用户 2026-06-18 反馈）。
 *
 * 规则（复刻 src/services/discount-eligibility.ts:autoJudgeOrderBusinessType，用户拍板「方案A：用新系统规则」）：
 *   整单**所有** course.categoryId 都「续费 eligible」才判 renew；任一不达标 → new；无课程项 → new。
 *   单 category 续费 eligible：该生【同 categoryId】、【本订单创建时点之前】的已支付(status∈5/10/20、未删)
 *   课程订单项，按季节分 rolling / seasonal 累计，rolling≥门槛 OR seasonal≥门槛。
 *   门槛读 SystemConfig（renew_threshold_rolling/seasonal，与 app 同源；缺省 40/30）。
 *
 * 与 live 规则的两处【迁移适配】（已实证等价、对历史课时零漏计）：
 *   ① 季节判定用 OrderItemPeriod.season（迁移恒有值；1订单项=1期；与 sku.seasonality 在「有 sku」项上
 *      100% 一致：rolling⟺season=NULL / seasonal⟺season有值），而非 sku.seasonality —— 因为部分迁移历史项
 *      丢了 skuId（戏剧 195 项/1.6万课时），照搬「sku.seasonality + skuId≠null」会漏计真实历史 → 误判招新。
 *   ② 历史项只要 courseId 非空即计（不要求 skuId 非空），同上。
 *
 * 写入范围 = 仅【本次迁移创建】的订单（05_orders idmap 的 order 映射值）；绝不按 campusId 全量扫，
 *   以免改到上线后新系统真实下单/人工单（Codex stop-review）。历史仍按 studentId【全局】查（跨校区完整）。
 * 必须在【全量迁完后】全局跑（migrate-all 收尾段）：跨校区订单的续费历史跨 dept，per-dept 中途跑会因
 *   dept 先后漏算历史，故不入 migrate-campus PHASES，仅由 migrate-all 在所有 dept 迁完后逐 dept 调用。
 *
 * UPDATE-only · 幂等（重算+覆盖）· 跳过 businessTypeOverride=true（尊重人工覆盖；迁移态本就全 false）·
 *   无 idmap 产出 · runInTx 原子。
 *
 *   npx tsx scripts/migrate-legacy/05x_backfill_business_type.ts --dept=119            # dry-run dev
 *   npx tsx scripts/migrate-legacy/05x_backfill_business_type.ts --dept=119 --apply    # 写 dev
 *   npx tsx scripts/migrate-legacy/05x_backfill_business_type.ts --dept=119 --prod --apply
 */
import { parseEtlOptions, banner, getPrisma, IdMapStore, ensureProdBackup, runInTx } from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import {
  RENEW_THRESHOLD_ROLLING_KEY,
  RENEW_THRESHOLD_SEASONAL_KEY,
  DEFAULT_RENEW_THRESHOLD_ROLLING,
  DEFAULT_RENEW_THRESHOLD_SEASONAL,
  RENEW_HISTORY_ORDER_STATUSES,
} from "../../src/lib/renew-threshold-constants";

async function main() {
  const opts = parseEtlOptions("05x_backfill_business_type");
  banner(opts);
  ensureProdBackup(opts);

  getCampusConfig(opts.deptId); // 校验 dept 合法
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  // ⚠️ 写入范围 = 仅【本次迁移创建】的订单（05_orders idmap 的 order 映射值），绝不按 campusId 全量扫——
  //   否则会改到上线后新系统真实下单/人工单（Codex stop-review）。与 06m 限定迁移实体同源。
  const orderMap = idmap.loadFrom("05_orders").order ?? {};
  const migratedOrderIds = [...new Set(Object.values(orderMap))] as string[];

  const prisma = getPrisma(opts);
  try {
    // ---- 续费门槛（读同一 SystemConfig key，线上改门槛两端同步）----
    const cfgRows = await prisma.systemConfig.findMany({
      where: { key: { in: [RENEW_THRESHOLD_ROLLING_KEY, RENEW_THRESHOLD_SEASONAL_KEY] } },
    });
    const cmap = new Map(cfgRows.map((r) => [r.key, r.value]));
    const parseThresh = (k: string, dflt: number) => {
      const v = cmap.get(k);
      const n = v == null ? NaN : parseInt(v, 10);
      return Number.isFinite(n) && n >= 0 ? n : dflt;
    };
    const rollingThreshold = parseThresh(RENEW_THRESHOLD_ROLLING_KEY, DEFAULT_RENEW_THRESHOLD_ROLLING);
    const seasonalThreshold = parseThresh(RENEW_THRESHOLD_SEASONAL_KEY, DEFAULT_RENEW_THRESHOLD_SEASONAL);

    // ---- 本次迁移订单（全状态都要归位 businessType；续费历史另按 paid 过滤）----
    if (migratedOrderIds.length === 0) {
      console.log(`\nℹ️ dept ${opts.deptId} 无 05_orders idmap 订单（未迁/无订单），跳过。`);
      return;
    }
    const orders = await prisma.order.findMany({
      where: { id: { in: migratedOrderIds } },
      select: { id: true, studentId: true, createdAt: true, businessType: true, businessTypeOverride: true },
    });
    if (orders.length === 0) {
      console.log(`\nℹ️ dept ${opts.deptId} 的迁移订单在库中不存在（idmap ${migratedOrderIds.length} 个），跳过。`);
      return;
    }
    const studentIds = [...new Set(orders.map((o) => o.studentId))];

    // ---- 每张订单自身的课程品类集合（决定要校验哪些 category）----
    const ownItems = await prisma.orderItem.findMany({
      where: { orderId: { in: orders.map((o) => o.id) }, courseId: { not: null } },
      select: { orderId: true, course: { select: { categoryId: true } } },
    });
    const orderCats = new Map<string, Set<string>>();
    for (const it of ownItems) {
      const cat = it.course?.categoryId;
      if (!cat) continue;
      let s = orderCats.get(it.orderId);
      if (!s) { s = new Set(); orderCats.set(it.orderId, s); }
      s.add(cat);
    }

    // ---- 历史池：这些学生【全局】已支付课程订单项（跨校区完整）----
    //   季节用 period.season（1项1期，按 seqNo 取首期）；课时用 item.period；不要求 skuId（兜历史丢 sku 项）。
    const histItems = await prisma.orderItem.findMany({
      where: {
        order: {
          studentId: { in: studentIds },
          status: { in: [...RENEW_HISTORY_ORDER_STATUSES] },
          deletedAt: null,
        },
        courseId: { not: null },
      },
      select: {
        period: true,
        course: { select: { categoryId: true } },
        order: { select: { studentId: true, createdAt: true } },
        periods: { select: { season: true }, orderBy: { seqNo: "asc" }, take: 1 },
      },
    });
    type H = { createdAt: Date; isSeasonal: boolean; hours: number };
    const hist = new Map<string, H[]>(); // key = studentId|categoryId
    for (const it of histItems) {
      const cat = it.course?.categoryId;
      if (!cat) continue;
      const season = it.periods[0]?.season ?? null;
      const key = `${it.order.studentId}|${cat}`;
      let arr = hist.get(key);
      if (!arr) { arr = []; hist.set(key, arr); }
      arr.push({ createdAt: it.order.createdAt, isSeasonal: season != null, hours: it.period ?? 0 });
    }

    const isCatEligible = (studentId: string, cat: string, before: Date): boolean => {
      const arr = hist.get(`${studentId}|${cat}`);
      if (!arr) return false;
      let rolling = 0, seasonal = 0;
      for (const h of arr) {
        if (h.createdAt >= before) continue; // 仅本订单创建时点【之前】的历史（含自排除）
        if (h.isSeasonal) seasonal += h.hours;
        else rolling += h.hours;
      }
      return rolling >= rollingThreshold || seasonal >= seasonalThreshold;
    };

    // ---- 判定 + 收集变更 ----
    const plan: { id: string; to: "new" | "renew" }[] = [];
    let skippedOverride = 0;
    const stats = { renew: 0, neu: 0, toRenew: 0, toNew: 0 };
    for (const o of orders) {
      if (o.businessTypeOverride) { skippedOverride++; continue; } // 尊重人工覆盖
      const cats = orderCats.get(o.id);
      const desired: "new" | "renew" =
        !cats || cats.size === 0
          ? "new"
          : [...cats].every((c) => isCatEligible(o.studentId, c, o.createdAt)) ? "renew" : "new";
      if (desired === "renew") stats.renew++; else stats.neu++;
      if (desired !== o.businessType) {
        plan.push({ id: o.id, to: desired });
        if (desired === "renew") stats.toRenew++; else stats.toNew++;
      }
    }

    if (opts.apply && plan.length) {
      await runInTx(prisma, opts, async (tx) => {
        for (const p of plan) {
          await tx.order.update({ where: { id: p.id }, data: { businessType: p.to } });
        }
      });
    }

    console.log(`\n统计 dept ${opts.deptId}（迁移订单 ${orders.length}）：`);
    console.log(`  订单 ${orders.length}（跳过人工覆盖 ${skippedOverride}）`);
    console.log(`  判定：续费 ${stats.renew} / 招新 ${stats.neu}`);
    console.log(`  变更：→续费 ${stats.toRenew} / →招新 ${stats.toNew}（共 ${plan.length}）`);
    console.log(`  门槛：rolling≥${rollingThreshold} / seasonal≥${seasonalThreshold}`);
    if (opts.apply) console.log(`\n✅ 已更新 ${plan.length} 单 businessType 到 ${opts.target}`);
    else console.log(`\n🟢 dry-run（未写库）。加 --apply 真正执行。`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ businessType 回填失败:", e.message); process.exit(1); });
