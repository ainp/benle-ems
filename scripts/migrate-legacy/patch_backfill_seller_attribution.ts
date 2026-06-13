/**
 * patch_backfill_seller_attribution - 回填订单 sellerId + 线索 salesUserId（2026-06-12 02 漏迁员工补迁的连带）
 *
 * 02 早期代码漏迁 15 员工 → 迁移时 mapSeller/newUser 命中不了 → 已迁订单 sellerId / 已迁线索 salesUserId 落 null。
 * 02 --orphans-only 补迁这些员工后，已迁订单/线索不会被 05/04 重处理（doneSnapshot 跳过 / 仅 null 才需补），
 * 故专门回填：反查旧库 seller_id/sales_user_id，经全局 02 idmap 命中则回填。
 *
 * 只填 null（where 双保险），绝不覆盖已有归属/运营态。幂等：已有值的行不在扫描范围。
 *
 *   npx tsx scripts/migrate-legacy/patch_backfill_seller_attribution.ts                 # dry-run dev
 *   npx tsx scripts/migrate-legacy/patch_backfill_seller_attribution.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/patch_backfill_seller_attribution.ts --prod --apply  # 写 prod
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parseEtlOptions, banner, getPrisma, getLegacyConn, ensureProdBackup, runInTx } from "./lib/etl";

const IDMAP_DIR = path.join(__dirname, "_idmap");

function loadMerged(phase: string, target: string, table: string): Map<string, string> {
  const re = new RegExp(`^${phase}\\.${target}(\\.d\\d+)?\\.json$`);
  const m = new Map<string, string>();
  for (const f of fs.readdirSync(IDMAP_DIR)) {
    if (!re.test(f)) continue;
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(path.join(IDMAP_DIR, f), "utf8"))[table] ?? {})) {
      m.set(k, v as string);
    }
  }
  return m;
}

const chunk = <T,>(arr: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, (i + 1) * n));

async function main() {
  const opts = parseEtlOptions("patch_backfill_seller_attribution");
  banner(opts);
  ensureProdBackup(opts);

  const orderMap = loadMerged("05_orders", opts.target, "order");   // 旧 order → 新
  const leadMap = loadMerged("04_marketing", opts.target, "lead");  // 旧 lead → 新
  const userMap = loadMerged("02_users", opts.target, "user");      // 旧 user → 新（全局）
  if (orderMap.size === 0) throw new Error("缺 05_orders idmap");
  const newToOldOrder = new Map([...orderMap.entries()].map(([o, n]) => [n, o]));
  const newToOldLead = new Map([...leadMap.entries()].map(([o, n]) => [n, o]));

  const prisma = getPrisma(opts);
  const legacy = await getLegacyConn();
  try {
    // ---- 订单 sellerId ----
    const nullSellerOrders: { id: string }[] = [];
    for (const ids of chunk([...orderMap.values()], 5000)) {
      nullSellerOrders.push(...await prisma.order.findMany({ where: { id: { in: ids }, sellerId: null }, select: { id: true } }));
    }
    const oldOrderIds = nullSellerOrders.map((o) => newToOldOrder.get(o.id)).filter((x): x is string => !!x);
    const oldSellerById = new Map<string, string>();
    for (const ids of chunk(oldOrderIds, 5000)) {
      const [rows] = await legacy.query<any[]>(`SELECT id, seller_id FROM trade_order WHERE id IN (${ids.join(",")})`);
      for (const r of rows) if (r.seller_id) oldSellerById.set(String(r.id), String(r.seller_id));
    }
    const orderFix: { id: string; sellerId: string }[] = [];
    for (const o of nullSellerOrders) {
      const oldSeller = oldSellerById.get(newToOldOrder.get(o.id) ?? "");
      const newSeller = oldSeller ? userMap.get(oldSeller) : undefined;
      if (newSeller) orderFix.push({ id: o.id, sellerId: newSeller });
    }
    console.log(`\n订单 sellerId=null: ${nullSellerOrders.length} | 可回填(旧seller经02 idmap命中): ${orderFix.length}`);

    // ---- 线索 salesUserId ----
    const nullSalesLeads: { id: string }[] = [];
    for (const ids of chunk([...leadMap.values()], 5000)) {
      nullSalesLeads.push(...await prisma.lead.findMany({ where: { id: { in: ids }, salesUserId: null }, select: { id: true } }));
    }
    const oldLeadIds = nullSalesLeads.map((l) => newToOldLead.get(l.id)).filter((x): x is string => !!x);
    const oldSalesById = new Map<string, string>();
    for (const ids of chunk(oldLeadIds, 5000)) {
      const [rows] = await legacy.query<any[]>(`SELECT id, sales_user_id FROM marketing_leads WHERE id IN (${ids.join(",")})`);
      for (const r of rows) if (r.sales_user_id) oldSalesById.set(String(r.id), String(r.sales_user_id));
    }
    const leadFix: { id: string; salesUserId: string }[] = [];
    for (const l of nullSalesLeads) {
      const oldSales = oldSalesById.get(newToOldLead.get(l.id) ?? "");
      const newSales = oldSales ? userMap.get(oldSales) : undefined;
      if (newSales) leadFix.push({ id: l.id, salesUserId: newSales });
    }
    console.log(`线索 salesUserId=null: ${nullSalesLeads.length} | 可回填(旧sales经02 idmap命中): ${leadFix.length}`);

    if (!opts.apply) { console.log("\n🟢 DRY-RUN 结束（未写库）。"); return; }

    let oUpd = 0, lUpd = 0;
    await runInTx(prisma, opts, async (tx) => {
      // 按 sellerId 分组 updateMany（where 带 sellerId:null 双保险）
      const byOrderSeller = new Map<string, string[]>();
      for (const f of orderFix) (byOrderSeller.get(f.sellerId) ?? byOrderSeller.set(f.sellerId, []).get(f.sellerId)!).push(f.id);
      for (const [sellerId, ids] of byOrderSeller) {
        for (const part of chunk(ids, 5000)) {
          const r = await tx.order.updateMany({ where: { id: { in: part }, sellerId: null }, data: { sellerId } });
          oUpd += r.count;
        }
      }
      const byLeadSales = new Map<string, string[]>();
      for (const f of leadFix) (byLeadSales.get(f.salesUserId) ?? byLeadSales.set(f.salesUserId, []).get(f.salesUserId)!).push(f.id);
      for (const [salesUserId, ids] of byLeadSales) {
        for (const part of chunk(ids, 5000)) {
          const r = await tx.lead.updateMany({ where: { id: { in: part }, salesUserId: null }, data: { salesUserId } });
          lUpd += r.count;
        }
      }
    });
    console.log(`\n🔴 APPLY 完成：订单 sellerId 回填 ${oUpd} | 线索 salesUserId 回填 ${lUpd}`);
  } finally {
    await legacy.end().catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
