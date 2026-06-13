/**
 * patch_link_classhour_orders - 课时账户回链订单（2026-06-12 R1 跨校区订单补迁的连带修复）
 *
 * 05_orders --orphans-only 补迁 256 笔跨校区单后，06m 当年因 orderItem 未命中而置空的
 * ClassHour.orderId/orderItemId 现在可以回链了。扫 06m idmap 内 orderItemId IS NULL 的行，
 * 反查旧库 order_id/order_item_id，命中（补迁后的）05 idmap 则回链；courseId 若与
 * orderItem.courseId 不一致按规则①（继承订单项，最高优先级）校正。
 *
 * 只写三个关联字段，绝不动 period/periodRemains/tuition 等数值。幂等：已链行不在扫描范围。
 *
 *   npx tsx scripts/migrate-legacy/patch_link_classhour_orders.ts                 # dry-run dev
 *   npx tsx scripts/migrate-legacy/patch_link_classhour_orders.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/patch_link_classhour_orders.ts --prod --apply  # 写 prod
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
  const opts = parseEtlOptions("patch_link_classhour_orders");
  banner(opts);
  ensureProdBackup(opts);

  const chMap = loadMerged("06m_class_hours", opts.target, "classHour");   // 旧 hour id → 新
  const orderMap = loadMerged("05_orders", opts.target, "order");          // 旧 order id → 新
  const itemMap = loadMerged("05_orders", opts.target, "orderItem");       // 旧 item id → 新
  if (chMap.size === 0 || orderMap.size === 0) throw new Error("缺 06m/05 idmap");
  const newToOldCh = new Map([...chMap.entries()].map(([o, n]) => [n, o]));

  const prisma = getPrisma(opts);
  try {
    // 未链行（仅迁移行：在 06m idmap 内）
    const unlinked: { id: string; courseId: string | null }[] = [];
    for (const ids of chunk([...chMap.values()], 5000)) {
      unlinked.push(...await prisma.classHour.findMany({
        where: { id: { in: ids }, orderItemId: null },
        select: { id: true, courseId: true },
      }));
    }
    console.log(`\n未链订单的迁移课时行: ${unlinked.length}`);

    // 旧库取这些行的 order_id/order_item_id
    const legacy = await getLegacyConn();
    const oldIds = unlinked.map((r) => newToOldCh.get(r.id)).filter((x): x is string => !!x);
    const lgById = new Map<string, { order_id: string; order_item_id: string }>();
    for (const ids of chunk(oldIds, 5000)) {
      const [rows] = await legacy.query<any[]>(
        `SELECT id, order_id, order_item_id FROM student_class_hour WHERE id IN (${ids.join(",")})`);
      for (const r of rows) lgById.set(String(r.id), { order_id: String(r.order_id ?? ""), order_item_id: String(r.order_item_id ?? "") });
    }
    await legacy.end();

    // 命中 05 idmap 的行 → 回链；courseId 按规则①校正
    type Link = { id: string; orderId: string | null; orderItemId: string; curCourseId: string | null };
    const links: Link[] = [];
    let noLegacyRef = 0, stillUnmapped = 0;
    for (const r of unlinked) {
      const lg = lgById.get(newToOldCh.get(r.id) ?? "");
      if (!lg || !lg.order_item_id || lg.order_item_id === "0") { noLegacyRef++; continue; }
      const newItem = itemMap.get(lg.order_item_id);
      if (!newItem) { stillUnmapped++; continue; }
      links.push({ id: r.id, orderId: orderMap.get(lg.order_id) ?? null, orderItemId: newItem, curCourseId: r.courseId });
    }
    console.log(`可回链: ${links.length} | 旧行本无订单引用(导入存量): ${noLegacyRef} | 引用仍未映射: ${stillUnmapped}`);

    // 规则① courseId 校正预览
    const oiCourse = new Map<string, string | null>();
    for (const ids of chunk([...new Set(links.map((l) => l.orderItemId))], 5000)) {
      for (const oi of await prisma.orderItem.findMany({ where: { id: { in: ids } }, select: { id: true, courseId: true } })) {
        oiCourse.set(oi.id, oi.courseId);
      }
    }
    const courseFix = links.filter((l) => {
      const c = oiCourse.get(l.orderItemId);
      return c && c !== l.curCourseId;
    });
    console.log(`courseId 按规则①校正: ${courseFix.length}`);

    if (!opts.apply) { console.log("\n🟢 DRY-RUN 结束（未写库）。"); return; }

    let updated = 0;
    await runInTx(prisma, opts, async (tx) => {
      for (const l of links) {
        const c = oiCourse.get(l.orderItemId);
        await tx.classHour.update({
          where: { id: l.id },
          data: { orderId: l.orderId, orderItemId: l.orderItemId, ...(c && c !== l.curCourseId ? { courseId: c } : {}) },
        });
        updated++;
      }
    });
    console.log(`\n🔴 APPLY 完成：回链 ${updated} 条（含 courseId 校正 ${courseFix.length}）`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
