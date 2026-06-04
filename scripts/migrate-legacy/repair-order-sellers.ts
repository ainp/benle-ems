/**
 * repair-order-sellers - 回补「因 02_users 跨校区 username 撞已迁账号被跳过」遗留的订单 seller 空缺。
 *
 * 背景：旧 02_users 冲突分支裸 continue → 跨校区 seller 未进本 dept idmap → 05_orders mapSeller 落 null。
 * 02_users 已修根因（复用账号 + 补 idmap）；但 05_orders 有 doneSnapshot，已迁订单不会被重跑覆盖，
 * 故已写库订单的 null sellerId 需本工具按【现已完整的 02_users idmap】定向回补。
 *
 * 安全：**只** update orders.sellerId（仅当当前为 NULL 且能解析到已迁用户时），绝不碰 items/periods/课时/金额。
 * 幂等：再次跑时已回补的单 sellerId 非 NULL → 不在候选集。dry-run 默认。
 *
 *   npx tsx scripts/migrate-legacy/repair-order-sellers.ts --dept=116            # dev dry-run
 *   npx tsx scripts/migrate-legacy/repair-order-sellers.ts --dept=116 --apply    # dev 写
 *   npx tsx scripts/migrate-legacy/repair-order-sellers.ts --dept=116 --prod --apply  # prod（先开隧道+设 PROD_DIRECT_URL）
 */
import { parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore, ensureProdBackup, runInTx, SEED_PROTECTED_USERNAMES } from "./lib/etl";
import { getCampusConfig } from "./campus-config";

async function main() {
  // 防呆：本工具是【独立手跑的 prod 写库脚本】，parseEtlOptions 缺省 deptId=114（迁移模板向后兼容）。
  // 若手滑漏掉 --dept= 会静默回补斗门珠峰(114) 订单 → 错校区写库。故强制显式指定，拒绝隐式默认。
  if (!process.argv.slice(2).some((a) => a.startsWith("--dept="))) {
    throw new Error("必须显式指定 --dept=<旧库dept>（如 --dept=116）。拒绝隐式默认 114，避免静默回补错校区订单。");
  }
  const opts = parseEtlOptions("repair-order-sellers");
  banner(opts);
  ensureProdBackup(opts); // prod+apply：写前 pg_dump 整库快照（与各迁移阶段同一门禁）
  const cfg = getCampusConfig(opts.deptId);
  const DEPT = opts.deptId;

  // 02_users idmap（旧 userId → 新 userId），现已含复用账号
  const userMap = new IdMapStore("02_users", opts.target, opts.deptId).load().all("user") as Record<string, string>;
  const skeleton = new IdMapStore("01_org_campus", opts.target, opts.deptId).load().loadFrom("01_org_campus");
  const campusId = skeleton.dept?.[String(DEPT)];
  if (!campusId) throw new Error(`缺 01_org_campus idmap dept=${DEPT}`);

  const prisma = getPrisma(opts);
  const legacy = await getLegacyConn();
  try {
    // 种子/系统账号 id：防御——即使 idmap 残留污染映射到 seedAdminId，也绝不把订单归到系统账号
    const protectedUserIds = new Set(
      (await prisma.user.findMany({
        where: { username: { in: [...SEED_PROTECTED_USERNAMES] }, deletedAt: null }, select: { id: true },
      })).map((u) => u.id)
    );
    // 本校区 sellerId 为 NULL 的订单（口径守卫：排除软删单，绝不回补已删订单的归属）
    const nullOrders = await prisma.order.findMany({
      where: { campusId, sellerId: null, deletedAt: null },
      select: { id: true, no: true },
    });
    console.log(`${cfg.campusName}：sellerId 为 NULL 的订单 ${nullOrders.length} 单`);
    if (nullOrders.length === 0) { console.log("无需回补。"); return; }

    // 旧库按 no 取 seller_id
    const nos = nullOrders.map((o) => o.no);
    const placeholders = nos.map(() => "?").join(",");
    const [legacyRows] = await legacy.query<any[]>(
      `SELECT no, seller_id FROM trade_order WHERE no IN (${placeholders})`, nos);
    const sellerByNo = new Map<string, number | null>(
      legacyRows.map((r) => [String(r.no), r.seller_id == null ? null : Number(r.seller_id)]));

    let fixable = 0, legacyNull = 0, unresolved = 0, protectedSkip = 0;
    const updates: { id: string; no: string; userId: string }[] = [];
    const unresolvedDetail: string[] = [];
    for (const o of nullOrders) {
      const sid = sellerByNo.get(o.no);
      if (sid == null || sid === 0) { legacyNull++; continue; } // 旧库本就空 → 合法 NULL，不动
      const newUid = userMap[String(sid)];
      if (!newUid) { unresolved++; unresolvedDetail.push(`${o.no}→旧seller ${sid}`); continue; }
      // 防御：旧 seller 是种子/系统账号（如 legacy admin），或 idmap 污染映射到 seedAdminId → 不归属，保持 NULL
      if (protectedUserIds.has(newUid)) { protectedSkip++; continue; }
      fixable++;
      updates.push({ id: o.id, no: o.no, userId: newUid });
    }
    console.log(`  可回补 ${fixable} / 旧库本就空(合法保留) ${legacyNull} / 系统账号不归属(保持NULL) ${protectedSkip} / 仍无法解析 ${unresolved}`);
    if (unresolved > 0) {
      console.log(`  ⚠ 仍无法解析（旧 seller 不在 02_users idmap，需先重跑修复后的 02_users --apply）：`);
      unresolvedDetail.slice(0, 10).forEach((d) => console.log(`     ${d}`));
    }

    if (!opts.apply) {
      console.log(`\n🟢 dry-run：未写库。加 --apply 回补 ${fixable} 单。`);
      return;
    }
    // 事务原子：要么全部回补、要么整体回滚，避免「部分单已改、部分失败」的半修复态
    await runInTx(prisma, opts, async (tx) => {
      for (const u of updates) {
        await tx.order.update({ where: { id: u.id }, data: { sellerId: u.userId } });
      }
    });
    console.log(`\n✅ 已回补 ${updates.length} 单 sellerId（${opts.target}，单事务提交）。`);
  } finally {
    await prisma.$disconnect();
    await legacy.end();
  }
}
main().catch((e) => { console.error("❌ 回补失败:", e.message); process.exit(1); });
