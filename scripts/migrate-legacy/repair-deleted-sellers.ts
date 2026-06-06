/**
 * @deprecated 2026-06-06 已退役 —— 由 02_users.ts 统一处理离职归属，请勿再运行本脚本。
 *   背景变更：02_users.ts 现已迁入 deleted=1 用户并标记离职（status=0 + deletedAt=login_date），
 *   05_orders 的 mapSeller 直接命中其 idmap，历史归属不再落 NULL，本墓碑方案无事可做。
 *   本脚本墓碑账号用 deletedAt=NULL（与新「离职=deletedAt 非null」语义冲突），切勿再跑以免污染。
 *   保留文件仅作历史参考。
 *
 * repair-deleted-sellers - 为「离职员工本部历史归属」建墓碑账号并回补 leads/orders 归属。
 *
 * 背景：02_users 按设计只迁 deleted=0 的在职用户（第 89 行 `WHERE id IN(..) AND deleted=0`）。
 *   离职员工（deleted=1）名下的 leads.salesUserId / leads.createdById / orders.sellerId 因此落 NULL，
 *   历史销售归属丢失。本工具为「deleted=1 且 home_dept==本dept」的离职员工建【墓碑账号】回补归属。
 *
 * 墓碑账号形态（对齐系统现有离职约定，详见 schema User.successorUserId 注释）：
 *   status=0（禁用，auth 要求 status=1 → **无法登录**）+ deletedAt=NULL（保留可查 → 报表/列表正确显示归属）
 *   + role=sales + 主校区=本部 + UserCampus 关联；passwordHash 沿用旧库（因 status=0 仍无法登录）。
 *
 * 范围与安全：
 *   - **只**为「deleted=1 且 home_dept==本dept」的引用用户建墓碑；其余一律跳过并报告原因：
 *       · 系统/种子账号（如 admin）→ 保持 NULL（不归属系统账号）
 *       · 在职但未迁（跨校区借用）→ 待其 home 校区迁移自愈
 *       · 离职但 home_dept!=本dept → 留待其 home 校区处理
 *   - **只** update 当前为 NULL 的 salesUserId/createdById/sellerId（绝不覆盖已有归属），不碰金额/课时/期。
 *   - 幂等：墓碑账号入本工具独立 idmap（不污染 02_users），重跑复用；已回补字段非 NULL → 不再候选。
 *   - dry-run 默认；--apply 单事务提交；prod+apply 写前 pg_dump。
 *
 *   npx tsx scripts/migrate-legacy/repair-deleted-sellers.ts --dept=113            # dev dry-run
 *   npx tsx scripts/migrate-legacy/repair-deleted-sellers.ts --dept=113 --apply    # dev 写
 *   npx tsx scripts/migrate-legacy/repair-deleted-sellers.ts --dept=113 --prod --apply  # prod（先开隧道+设 PROD_DIRECT_URL）
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx, SEED_PROTECTED_USERNAMES,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";

const toBool = (v: any) => (Buffer.isBuffer(v) ? v[0] === 1 : Number(v) === 1);

async function main() {
  // 退役守卫（2026-06-06）：本脚本已被 02_users.ts 的统一离职处理取代，墓碑 deletedAt=NULL 语义已过时。
  // 误跑会污染数据。如确需运行历史逻辑，须显式 --force-deprecated 并自行承担后果。
  if (!process.argv.slice(2).includes("--force-deprecated")) {
    throw new Error("repair-deleted-sellers 已于 2026-06-06 退役（离职归属改由 02_users.ts 统一处理，详见文件头 @deprecated）。请勿运行。");
  }
  // 防呆：本工具是【独立手跑的 prod 写库脚本】，parseEtlOptions 缺省 deptId=114。
  // 漏 --dept= 会静默回补斗门珠峰(114)。强制显式指定，拒绝隐式默认。
  if (!process.argv.slice(2).some((a) => a.startsWith("--dept="))) {
    throw new Error("必须显式指定 --dept=<旧库dept>（如 --dept=113）。拒绝隐式默认 114，避免静默写错校区。");
  }
  const opts = parseEtlOptions("repair-deleted-sellers");
  banner(opts);
  ensureProdBackup(opts); // prod+apply：写前 pg_dump 整库快照
  const DEPT = opts.deptId;
  const cfg = getCampusConfig(DEPT);

  // idmap：02_users（已迁用户）+ 01_org_campus（campus/org）+ 03_students（student）
  const usersIdmap = new IdMapStore("02_users", opts.target, DEPT).load();
  const migratedUserMap = usersIdmap.all("user") as Record<string, string>;
  const skeleton = usersIdmap.loadFrom("01_org_campus");
  const campusId = skeleton.dept?.[String(DEPT)];
  const orgId = skeleton.org?.[cfg.orgCode];
  if (!campusId || !orgId) throw new Error(`缺 01_org_campus idmap（dept ${DEPT} / org ${cfg.orgCode}）`);
  const studentMap = new IdMapStore("03_students", opts.target, DEPT).load().all("student") as Record<string, string>;
  if (Object.keys(studentMap).length === 0) throw new Error("缺 03_students idmap → 先跑 03_students --apply");

  // 本工具自有 idmap（墓碑账号 oldUserId→newUserId），与 02_users 隔离
  const tombIdmap = new IdMapStore("repair-deleted-sellers", opts.target, DEPT).load();

  const prisma = getPrisma(opts);
  const legacy = await getLegacyConn();
  try {
    // ---- 1. 本 dept 被 leads/orders 引用、但未迁的旧 user ----
    const [refRows] = await legacy.query<any[]>(`
      SELECT DISTINCT uid FROM (
        SELECT sales_user_id uid FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0 AND sales_user_id IS NOT NULL AND sales_user_id<>0
        UNION SELECT creator FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0 AND creator IS NOT NULL AND creator<>0
        UNION SELECT seller_id FROM trade_order WHERE dept_id=${DEPT} AND deleted=0 AND seller_id IS NOT NULL AND seller_id<>0
      ) t`);
    const unmigrated = refRows.map((r) => Number(r.uid)).filter((id) => !migratedUserMap[String(id)]);
    if (unmigrated.length === 0) { console.log("✅ 无未迁引用用户，无需回补。"); return; }

    const [lu] = await legacy.query<any[]>(
      `SELECT id, username, password, nickname, mobile, email, avatar, dept_id, status, deleted FROM system_users WHERE id IN (${unmigrated.join(",")})`);
    const luById = new Map<number, any>(lu.map((u) => [Number(u.id), u]));

    // ---- 2. 分类：仅「deleted=1 + home_dept==DEPT + 非种子」→ 墓碑回补 ----
    const tombstones: any[] = [];
    const skipped: string[] = [];
    for (const id of unmigrated) {
      const u = luById.get(id);
      if (!u) { skipped.push(`旧id=${id} → system_users 查无此人(疑硬删)，跳过`); continue; }
      const name = u.nickname || u.username;
      if (SEED_PROTECTED_USERNAMES.has(String(u.username))) { skipped.push(`旧id=${id} ${name} → 种子/系统账号，保持NULL`); continue; }
      if (!toBool(u.deleted)) { skipped.push(`旧id=${id} ${name}(home=${u.dept_id}) → 在职未迁(跨校区借用，待其home校区迁移自愈)，跳过`); continue; }
      if (Number(u.dept_id) !== DEPT) { skipped.push(`旧id=${id} ${name}(home=${u.dept_id}) → 离职但非本部归属，留待其home校区处理，跳过`); continue; }
      tombstones.push(u);
    }
    console.log(`\n未迁引用用户 ${unmigrated.length}：墓碑回补 ${tombstones.length} / 跳过 ${skipped.length}`);
    skipped.forEach((s) => console.log(`   - ${s}`));
    if (tombstones.length === 0) { console.log("\n无需建墓碑账号。"); return; }
    tombstones.forEach((u) => console.log(`   ✦ 墓碑：旧id=${u.id} ${u.nickname || u.username}（username=${u.username}）→ status=禁用 + deletedAt=NULL + role=sales`));

    // ---- 3. 待回补明细 ----
    const tombOldIds = tombstones.map((u) => Number(u.id));
    const [legacyLeads] = await legacy.query<any[]>(
      `SELECT id, student_id, sales_user_id, creator FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0 AND (sales_user_id IN (${tombOldIds.join(",")}) OR creator IN (${tombOldIds.join(",")}))`);
    const [legacyOrders] = await legacy.query<any[]>(
      `SELECT no, seller_id FROM trade_order WHERE dept_id=${DEPT} AND deleted=0 AND seller_id IN (${tombOldIds.join(",")})`);

    // 新系统 sales 角色 + 种子账号防御集
    const salesRole = await prisma.role.findFirst({ where: { code: "sales" }, select: { id: true } });
    if (!salesRole) throw new Error("新系统缺 sales 角色（请先 seed 角色）");
    const protectedUserIds = new Set(
      (await prisma.user.findMany({
        where: { username: { in: [...SEED_PROTECTED_USERNAMES] }, deletedAt: null }, select: { id: true },
      })).map((u) => u.id));

    const stats = { tombCreated: 0, tombReused: 0, leadSales: 0, leadCreator: 0, orderSeller: 0, orderSkip: 0, leadSkip: 0 };
    const touchedLeadIds: string[] = [];
    const touchedOrderIds: string[] = [];

    await runInTx(prisma, opts, async (tx) => {
      // 3a. 建/复用墓碑账号
      const oldToNew = new Map<number, string>();
      for (const u of tombstones) {
        const oldId = String(u.id);
        let resolvedId: string;

        // 复用**只**走本工具 tombIdmap（按 oldId 精确）——绝不按 username 猜复用。
        // 理由：username=手机号，可能被【其它校区被 02_users 迁入的真人】占用（甚至该真人已停用 status=0），
        //       任何「username + 状态」的宽匹配都堵不住「错挂到同号真人」。没有字段能可靠区分墓碑 vs 真人停用号。
        const idmapId = tombIdmap.get("user", oldId);
        if (idmapId) {
          if (protectedUserIds.has(idmapId)) throw new Error(`墓碑 idmap 解析到种子/系统账号 ${idmapId}，中止（回滚）`);
          // 校验 idmap 解析到的账号【满足 create 时声明的全部不可变墓碑不变量】，绝不盲信 idmap
          //（可能陈旧/污染/账号被删改）：存在 + username 与旧库一致(同一人) + status=0(禁用，无法登录)
          //  + deletedAt=NULL(墓碑形态) + campusId=本校区(主校区归属，防指向他校墓碑/错位)。
          const tomb = await tx.user.findUnique({ where: { id: idmapId }, select: { username: true, status: true, deletedAt: true, campusId: true } });
          if (!tomb) throw new Error(`idmap 墓碑 ${oldId}→${idmapId} 指向的账号已不存在（疑被删）。请人工核查 ${tombIdmap.fileName()}。`);
          if (tomb.username !== String(u.username)) throw new Error(`idmap 墓碑 ${oldId}→${idmapId} 账号 username=${tomb.username} 与旧库 ${u.username} 不符（idmap 错位/污染），拒绝复用，请人工核查。`);
          if (tomb.status !== 0 || tomb.deletedAt !== null) throw new Error(`idmap 墓碑 ${oldId}→${idmapId}(${tomb.username}) 形态异常：status=${tomb.status}/deletedAt=${tomb.deletedAt ?? "NULL"}（期望 status=0 且 deletedAt=NULL），拒绝复用，请人工核查。`);
          if (tomb.campusId !== campusId) throw new Error(`idmap 墓碑 ${oldId}→${idmapId}(${tomb.username}) 主校区 campusId=${tomb.campusId} 非本校区 ${campusId}（疑指向他校墓碑/错位），拒绝复用，请人工核查。`);
          resolvedId = idmapId;
          stats.tombReused++;
        } else {
          // idmap 无此墓碑 → 准备新建。先查 username 是否已被 deletedAt=NULL 账号占用（partial-unique 域）：
          // 若占用，**fail-loud 拒绝**而非自动复用——可能是其它校区真人/历史墓碑，须人工核查恢复 idmap，
          // 绝不静默把历史归属挂到一个我无法确证就是本墓碑的账号上。
          const clash = await tx.user.findFirst({ where: { username: String(u.username), deletedAt: null }, select: { id: true, status: true } });
          if (clash) {
            throw new Error(
              `username ${u.username}(旧id ${oldId}) 已存在 deletedAt=NULL 账号 ${clash.id}(status=${clash.status})，但不在本工具 idmap（${tombIdmap.fileName()}）。` +
              `拒绝自动复用（可能是其它校区真人或历史墓碑，无法确证）。请人工核查：若确为本墓碑，恢复/补写 idmap 映射 ${oldId}→${clash.id} 后重跑；否则人工处置。`
            );
          }
          const created = await tx.user.create({
            data: {
              username: String(u.username),
              passwordHash: String(u.password), // $2a$ 原样；status=0 仍无法登录
              nickname: String(u.nickname || u.username),
              mobile: (u.mobile as string) || null,
              email: (u.email as string) || null,
              avatar: (u.avatar as string) || null,
              campusId,
              status: 0, // 禁用=离职：auth 要求 status=1 → 无法登录
            },
          });
          resolvedId = created.id;
          stats.tombCreated++;
        }

        // 关系型墓碑不变量（sales 角色 + 本校区 UserCampus）幂等自愈——create 与 reuse 共用：
        // 保证无论新建还是复用，跑完都满足 create 路径声明的全部不变量（复用路径若历史缺角色/关联也补齐）。
        await tx.userRole.upsert({
          where: { userId_roleId: { userId: resolvedId, roleId: salesRole.id } },
          update: {}, create: { userId: resolvedId, roleId: salesRole.id },
        });
        await tx.userCampus.upsert({
          where: { userId_campusId: { userId: resolvedId, campusId } },
          update: {}, create: { userId: resolvedId, campusId },
        });
        oldToNew.set(Number(u.id), resolvedId);
        tombIdmap.set("user", oldId, resolvedId);
      }

      // 3b. 回补 leads（按 studentId 定位 prod lead；仅 NULL→墓碑）
      for (const l of legacyLeads) {
        const sid = studentMap[String(l.student_id)];
        if (!sid) { stats.leadSkip++; continue; }
        const lead = await tx.lead.findUnique({ where: { studentId: sid }, select: { id: true, campusId: true, deletedAt: true, salesUserId: true, createdById: true } });
        if (!lead) { stats.leadSkip++; continue; }
        // 口径守卫：仅回补【确属本校区且未软删】的线索——防 studentId(全局唯一) 跨校区/已删错挂
        if (lead.campusId !== campusId || lead.deletedAt !== null) { stats.leadSkip++; continue; }
        const data: Record<string, string> = {};
        if (l.sales_user_id && oldToNew.has(Number(l.sales_user_id)) && lead.salesUserId == null) data.salesUserId = oldToNew.get(Number(l.sales_user_id))!;
        if (l.creator && oldToNew.has(Number(l.creator)) && lead.createdById == null) data.createdById = oldToNew.get(Number(l.creator))!;
        if (Object.keys(data).length === 0) continue;
        await tx.lead.update({ where: { id: lead.id }, data });
        touchedLeadIds.push(lead.id);
        if (data.salesUserId) stats.leadSales++;
        if (data.createdById) stats.leadCreator++;
      }

      // 3c. 回补 orders（按 no 定位，但**圈定本校区且未软删**；仅 NULL→墓碑）
      for (const o of legacyOrders) {
        const newSeller = oldToNew.get(Number(o.seller_id));
        if (!newSeller) continue;
        // 口径守卫：no 全局唯一，但仍显式限定 campusId + 未软删——防跨校区错挂/动到已删单
        const ord = await tx.order.findFirst({ where: { no: String(o.no), campusId, deletedAt: null }, select: { id: true, sellerId: true } });
        if (!ord) { stats.orderSkip++; continue; }
        if (ord.sellerId != null) { stats.orderSkip++; continue; }
        await tx.order.update({ where: { id: ord.id }, data: { sellerId: newSeller } });
        touchedOrderIds.push(ord.id);
        stats.orderSeller++;
      }

      // 3d. 安全门禁（superuser 读，须在 assertVisibleInTx 之前）：
      //     **仅校验本次 touch 的记录**——不得被本工具归到种子/系统账号
      //     （存量数据里 lead.createdById 早已指向 seed admin 的，与本次回补无关，不在校验范围）
      const protIds = [...protectedUserIds];
      if (protIds.length > 0) {
        if (touchedLeadIds.length > 0) {
          const badLead = await tx.lead.count({ where: { id: { in: touchedLeadIds }, OR: [{ salesUserId: { in: protIds } }, { createdById: { in: protIds } }] } });
          if (badLead > 0) throw new Error(`归属校验失败：本次回补的 ${badLead} lead 被归到种子/系统账号（回滚）`);
        }
        if (touchedOrderIds.length > 0) {
          const badOrder = await tx.order.count({ where: { id: { in: touchedOrderIds }, sellerId: { in: protIds } } });
          if (badOrder > 0) throw new Error(`归属校验失败：本次回补的 ${badOrder} order 被归到种子/系统账号（回滚）`);
        }
      }
      // 墓碑账号必须全部 status=0（无法登录）
      const tombIds = [...oldToNew.values()];
      const notDisabled = await tx.user.count({ where: { id: { in: tombIds }, status: { not: 0 } } });
      if (notDisabled > 0) throw new Error(`墓碑账号校验失败：${notDisabled} 个 status!=0（可登录，回滚）`);

      // 3e. RLS 可见性加固（leads 受 RLS）：回补后的 lead 在 HQ org 上下文仍可见。**必须最后一步**
      if (touchedLeadIds.length > 0) {
        await assertVisibleInTx(tx, orgId, async (vtx) => {
          const r = await vtx.$queryRawUnsafe<{ n: number }[]>(`SELECT COUNT(*)::int n FROM leads WHERE id = ANY($1)`, touchedLeadIds);
          return [{ label: "回补 lead RLS 可见", actual: r[0].n, expected: new Set(touchedLeadIds).size }];
        });
      }
    });

    console.log(`\n统计：墓碑 新建 ${stats.tombCreated}/复用 ${stats.tombReused} | lead.salesUserId ${stats.leadSales} | lead.createdById ${stats.leadCreator} | order.sellerId ${stats.orderSeller}（跳过已有 ${stats.orderSkip}）| lead 无法定位跳过 ${stats.leadSkip}`);
    if (opts.apply) {
      tombIdmap.save();
      console.log(`\n✅ 已写入 ${opts.target}（单事务提交）并保存墓碑 idmap（${tombIdmap.fileName()}）。`);
    } else {
      console.log(`\n🟢 dry-run：未写库（已回滚）。加 --apply 执行。`);
    }
  } finally {
    await prisma.$disconnect();
    await legacy.end();
  }
}
main().catch((e) => { console.error("❌ 回补失败:", e.message); process.exit(1); });
