/**
 * 02_users - Phase 2：用户 + 角色 + 多校区关联
 *
 * 范围（用户确认）：dept=114 ∪ 斗门珠峰业务引用的用户 ∪ 校区负责人 = 并集（约 24 人）。
 * 角色（用户确认）：旧 system_role/post 失真，从【业务行为】反推：
 *   classes_teacher→teacher / order.seller·leads.sales·telemarketing·marketer·sub→sales /
 *   leads.receptionist→receptionist / dept.leader→campus_admin / system_role.super_admin→super_admin。
 * 主校区 + 写核心字段的决策按【本 dept 是否拥有该用户】= isHome（旧库 home dept==当前 dept），不看 idmap 是否已有：
 *   · isHome → 拥有该记录：写全字段（含 campusId=本营、$2a$ 密码原样），新建或认领被先迁校区抢先建的号。
 *   · 跨校区借用且账号已存在 → 仅补本 dept idmap（防下游 05_orders/04_marketing 的 seller/sales 解析成 null）
 *     + 补 UserCampus（防 auth.ts 校区级行级过滤看不到本校区数据）+ 并入角色；**绝不覆盖核心字段/主校区/密码**。
 *   · 借用且账号尚不存在 → 临时建（主校区=当前），待其本营迁移时认领自愈。
 * 角色一律 union（非校区维度，多校区同一人按各校区业务累计）。重跑/跨 dept 顺序均幂等、永不 clobber 借用账号。
 *
 * 离职处理（用户决策 2026-06-06，取代旧 repair-deleted-sellers.ts 墓碑方案）：
 *   旧库「停用」(status=1) 或「已删除」(deleted=1) → 新系统「离职」(deletedAt=旧库 login_date，无则迁移运行日)。
 *   取数不再过滤 deleted=0（deleted=1 一并迁入），离职账号回补历史归属（orders.sellerId/leads 等 mapSeller 可命中）。
 *   离职账号绝不走 username 兜底解析（防止软删后 username 复用，误并进同名在职账号）。
 *
 *   npx tsx scripts/migrate-legacy/02_users.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/02_users.ts --prod --apply  # 写 prod（先开隧道+设 PROD_DIRECT_URL）
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, SEED_PROTECTED_USERNAMES,
} from "./lib/etl";
import { writeWorklist } from "./lib/review"; // 零静默丢弃：无角色员工落人类可读 worklist
import { getCampusConfig } from "./campus-config";
import type { Connection } from "mysql2/promise";

// DEPT 改由 main 内 opts.deptId 提供（--dept 参数化）
const mapStatus = (s: number) => (Number(s) === 0 ? 1 : 0); // 旧 0正常→新 1启用，旧 1停用→新 0停用
// 离职判定（用户决策 2026-06-06）：旧库「停用」(status=1) 或「已删除」(deleted=1) 一律视为新系统「离职」(deletedAt 非null)。
// deletedAt 时间源 = 旧库 login_date（末次登录，最接近离职前最后活跃；未登录过则回退迁移运行日）。
//   旧库 update_time 实测 67% 被批量刷成迁移日，不反映真实离职，已弃用；deletedAt 仅审计意义，业务只用其非null性。
// 取代旧 repair-deleted-sellers.ts 墓碑方案（deletedAt=NULL），由本脚本统一处理所有离职归属。
const isLeftUser = (u: { status: unknown; deleted: unknown }) => Number(u.status) === 1 || Number(u.deleted) === 1;


/** 查一列 bigint id 集合 */
async function queryIds(conn: Connection, sql: string): Promise<number[]> {
  const [rows] = await conn.query<any[]>(sql);
  return rows.map((r) => r.uid).filter((x) => x != null).map(Number);
}

async function main() {
  // --orphans-only：仅补「全局 02 idmap 未命中」的漏迁员工（早期 02 代码 idSet 未纳入 dept 全员所致，
  //   2026-06-12 量化盘点见 review_migration_silent_drops.md）。跳过所有已迁用户 → 绝不 update 覆盖运营态
  //   （改过的密码/昵称/角色），仅 create 漏掉的人。与 05_orders --orphans-only 同源（lessons #286）。
  const opts = parseEtlOptions("02_users", { boolFlags: ["--orphans-only"] });
  const orphansOnly = process.argv.includes("--orphans-only");
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const DEPT = opts.deptId;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const skeleton = idmap.loadFrom("01_org_campus");
  const campusId = skeleton.dept?.[String(DEPT)];
  const orgId = skeleton.org?.[cfg.orgCode];
  if (!campusId || !orgId) throw new Error(`缺 Phase 1 idmap（org HQ / dept ${DEPT}）→ 请先跑 01_org_campus --apply`);
  console.log(`${cfg.campusName} campusId=${campusId}  HQ orgId=${orgId}`);

  const legacy = await getLegacyConn();

  // ---- 1. 角色反推：预查各业务位置的 user 集合 ----
  const teacherIds = new Set(await queryIds(legacy,
    `SELECT DISTINCT ct.user_id uid FROM classes_teacher ct
     JOIN classes_info ci ON ci.id=ct.classes_id WHERE ci.dept_id=${DEPT} AND ct.deleted=0`));
  const salesIds = new Set(await queryIds(legacy,
    `SELECT DISTINCT seller_id uid FROM trade_order WHERE dept_id=${DEPT} AND deleted=0
     UNION SELECT DISTINCT sales_user_id FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0
     UNION SELECT DISTINCT sales_sub_user_id FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0
     UNION SELECT DISTINCT telemarketing_user_id FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0
     UNION SELECT DISTINCT marketer_user_id FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0`));
  const receptionistIds = new Set(await queryIds(legacy,
    `SELECT DISTINCT receptionist_user_id uid FROM marketing_leads WHERE campus_id=${DEPT} AND deleted=0`));
  const [[deptRow]] = await legacy.query<any[]>(`SELECT leader_user_id FROM system_dept WHERE id=${DEPT}`);
  const leaderId = deptRow?.leader_user_id ? Number(deptRow.leader_user_id) : null;
  const superAdminIds = new Set(await queryIds(legacy,
    `SELECT DISTINCT ur.user_id uid FROM system_user_role ur JOIN system_role r ON r.id=ur.role_id
     WHERE r.code='super_admin' AND ur.deleted=0`));

  // ---- 2. 并集用户集合 ----
  const idSet = new Set<number>();
  // 本 dept 全部用户：去掉 deleted=0 过滤，deleted=1（已离职）也纳入迁移（用户决策：迁入并标记离职）
  (await queryIds(legacy, `SELECT id uid FROM system_users WHERE dept_id=${DEPT} AND tenant_id=1`)).forEach((i) => idSet.add(i));
  [...teacherIds, ...salesIds, ...receptionistIds].forEach((i) => idSet.add(i));
  if (leaderId) idSet.add(leaderId);
  console.log(`\n并集用户数 = ${idSet.size}（dept${DEPT} ∪ 业务引用 ∪ 校区负责人）`);

  const reverseRoles = (uid: number): string[] => {
    const codes: string[] = [];
    if (superAdminIds.has(uid)) codes.push("super_admin");
    if (leaderId === uid) codes.push("campus_admin");
    if (teacherIds.has(uid)) codes.push("teacher");
    if (salesIds.has(uid)) codes.push("sales");
    if (receptionistIds.has(uid)) codes.push("receptionist");
    return [...new Set(codes)];
  };

  // ---- 3. 拉取用户完整记录 ----
  const ids = [...idSet].join(",");
  const [users] = await legacy.query<any[]>(
    `SELECT id, username, password, nickname, email, mobile, avatar, status, dept_id, (deleted+0) deleted, login_date
     FROM system_users WHERE id IN (${ids}) ORDER BY id`);
  await legacy.end();
  // 离职时间回退值：旧库无末次登录(login_date)时统一用迁移运行日（单次取值，全批一致）
  const migratedAt = new Date();

  // 角色分布预览
  const roleCount: Record<string, number> = {};
  let noRole = 0;
  for (const u of users) {
    const rs = reverseRoles(Number(u.id));
    if (rs.length === 0) noRole++;
    rs.forEach((c) => (roleCount[c] = (roleCount[c] || 0) + 1));
  }
  console.log("角色反推分布:", JSON.stringify(roleCount), `| 无角色 ${noRole} 人`);

  // orphans-only：全局 02 idmap（跨 dept 合并）——判断某 user 是否已在任何 dept 迁入
  const globalUserMap = orphansOnly ? idmap.loadGlobalUserMap() : {};
  const prisma = getPrisma(opts);
  const stats = { created: 0, updated: 0, attached: 0, protectedSkip: 0, orphansSkip: 0, userRoles: 0, userCampuses: 0, left: 0 };
  const conflicts: string[] = [];
  // 迁入但反推不出任何角色的员工（登录无权限）→ 落 worklist 供运营指派
  const noRoleUsers: Array<{ oldId: string; newId: string; nickname: string; mobile: string; isHome: boolean }> = [];
  // 本次循环实际处理（create/update/attached）的 userId——门禁只验本次写的，不验历史已迁
  // （orphans 模式跳过历史已迁用户不补 UserCampus，若用 idmap.all 全量会误检历史 UserCampus 缺失）
  const touchedUserIds: string[] = [];
  try {
    // 新系统 Role code→id
    const roleRows = await prisma.role.findMany({ select: { id: true, code: true } });
    const roleByCode = new Map(roleRows.map((r) => [r.code, r.id]));
    for (const c of ["super_admin", "campus_admin", "sales", "teacher", "receptionist", "finance"]) {
      if (!roleByCode.has(c)) throw new Error(`新系统 Role 缺 code=${c}（请先 seed 角色）`);
    }

    // 种子/系统账号的真实 user id：保护其绝不被迁移写入/链接，并据此清除历史 idmap 污染
    // （pre-guard 运行可能把 legacy admin oldId 映射到 seedAdminId）。
    const protectedUserIds = new Set(
      (await prisma.user.findMany({
        where: { username: { in: [...SEED_PROTECTED_USERNAMES] }, deletedAt: null }, select: { id: true },
      })).map((u) => u.id)
    );

    await runInTx(prisma, opts, async (tx) => {
      for (const u of users) {
        const oldId = String(u.id);
        // orphans-only：跳过全局已迁用户（只补漏迁的，绝不 update 覆盖运营态）
        if (orphansOnly && globalUserMap[oldId]) { stats.orphansSkip++; continue; }
        const username = String(u.username);
        // 种子/系统账号保护：旧库若有同名用户，绝不迁移/覆盖（保护 seed admin 等），保留原撞名保护语义。
        if (SEED_PROTECTED_USERNAMES.has(username)) {
          // 清除历史污染：pre-guard 运行可能已把该 admin oldId 写入 idmap（→ seedAdminId），留着会被下游 05/04/repair 误用。
          if (idmap.delete("user", oldId)) console.log(`   🧹 清除 idmap 污染: user[${oldId}]（种子账号 ${username}）`);
          conflicts.push(`${username}(${u.nickname || ""}) → 撞种子/系统账号，保护跳过（不迁移、不写任何字段）`);
          stats.protectedSkip++;
          continue;
        }
        const roles = reverseRoles(Number(u.id));
        const isHome = Number(u.dept_id) === DEPT; // 旧库 home dept == 当前 dept → 当前校区是其本营
        // orphans-only 只补「本营在当前 dept」的漏迁员工；借用账号（isHome=false）由其本营 dept 的 orphans-only 负责。
        // 副作用：本营 dept 不在迁移范围的账号（如 dept101「本乐戏剧」总部默认账号）永不被补 → 不会误建到校区。
        if (orphansOnly && !isHome) { stats.orphansSkip++; continue; }

        let userId = idmap.get("user", oldId);
        // 解析现有账号（idmap 优先；username 兜底——更早校区因业务引用先把同 username 建过号）。
        // idmap 按 dept 分文件、跨 dept 互相隔离，跨校区复用同一用户**全靠此 DB 查询**，离职账号也必须能复用，否则每个
        // 引用它的校区都新建 → 重复用户。按在职/离职分流匹配，避免互相误并：
        //  · 在职账号 → 只复用同名【在职】账号（deletedAt=null）
        //  · 离职账号 → 只复用同名【离职】账号（deletedAt 非null）：绝不并入在职同名账号（旧库软删后 username 可复用，
        //    findFirst(deletedAt:null) 会把两个不同的人合并），同时保证离职账号跨 dept 复用、不重复建。
        //    残留局限：两个不同人若都离职且同 username 会被合并（username 兜底固有局限，概率极低且仅限离职账号；
        //    彻底消除需在 User 表存 legacy oldId，留待真实迁移前评估）。
        if (!userId) {
          const existing = isLeftUser(u)
            ? await tx.user.findFirst({ where: { username, deletedAt: { not: null } }, select: { id: true } })
            : await tx.user.findFirst({ where: { username, deletedAt: null }, select: { id: true } });
          if (existing) userId = existing.id;
        }
        const exists = !!userId;

        // 防御层 2：解析结果命中种子/系统账号（idmap 历史污染，或非 admin 行经污染映射命中 seedAdminId）→
        // 清除污染条目并跳过。username 守卫只拦「当前行 username=admin」，拦不住「污染把别的 oldId 映射到 seedAdminId」。
        if (exists && protectedUserIds.has(userId!)) {
          if (idmap.delete("user", oldId)) console.log(`   🧹 清除 idmap 污染: user[${oldId}]→${userId}（解析到种子/系统账号）`);
          conflicts.push(`${username}(${u.nickname || ""}) → 解析到种子/系统账号 ${userId}，保护跳过（已清污染条目）`);
          stats.protectedSkip++;
          continue;
        }

        // 离职判定：停用(status=1) 或 已删除(deleted=1) → deletedAt=login_date(无则迁移日)；在职(status=0,deleted=0) → null
        const left = isLeftUser(u);
        const data = {
          username,
          passwordHash: String(u.password), // $2a$ 原样
          nickname: String(u.nickname || username),
          avatar: (u.avatar as string) || null,
          email: (u.email as string) || null,
          mobile: (u.mobile as string) || null,
          campusId, // 主校区=当前校区
          // 离职账号一律停用（对齐前端 offboard「离职+停用」语义；否则 deleted=1 旧 status=0 经 mapStatus 会误成启用，UI 显示「启用+已离职」矛盾态）
          status: left ? 0 : mapStatus(u.status),
          deletedAt: left ? (u.login_date ? new Date(u.login_date) : migratedAt) : null,
        };

        // 是否写核心字段，由【本 dept 是否拥有该用户】= isHome 决定，**不**看 idmap 是否已有
        // （否则重跑时 idmap 已落 → 误判为可全量 update → 覆盖跨校区借用账号的主校区/密码，Codex stop-time 抓出）。
        //  · exists && !isHome → 跨校区借用且账号已存在：仅补 idmap/UserCampus/角色，绝不覆盖核心字段（含主校区/密码）。
        //    首跑与重跑都走这里 → 幂等、永不 clobber。
        //  · isHome（拥有该记录，含被先迁校区抢先建后由本营认领）→ 写全字段，主校区=本营（修正"先到先得"）。
        //  · !exists && !isHome → 借用账号尚不存在：临时建（主校区=当前），待其本营迁移时认领自愈。
        if (exists && !isHome) {
          conflicts.push(`${username}(${u.nickname || ""}) → 复用 user ${userId}（跨校区引用，仅补关联，主校区不动）`);
          stats.attached++;
        } else if (exists) {
          await tx.user.update({ where: { id: userId! }, data });
          stats.updated++;
          if (left) stats.left++;
        } else {
          const created = await tx.user.create({ data });
          userId = created.id;
          stats.created++;
          if (left) stats.left++;
        }
        idmap.set("user", oldId, userId!);
        touchedUserIds.push(userId!);
        if (roles.length === 0) noRoleUsers.push({ oldId, newId: userId!, nickname: String(u.nickname || username), mobile: String(u.mobile || ""), isHome });

        // UserRole：一律 union（upsert，不删）——角色非校区维度，多校区同一人按各校区业务累计；跨重跑/跨 dept 幂等。
        for (const code of roles) {
          await tx.userRole.upsert({
            where: { userId_roleId: { userId: userId!, roleId: roleByCode.get(code)! } },
            update: {},
            create: { userId: userId!, roleId: roleByCode.get(code)! },
          });
          stats.userRoles++;
        }

        // UserCampus（user ↔ 当前校区，幂等 upsert）——借用账号也补这条，保证跨校区可见性
        await tx.userCampus.upsert({
          where: { userId_campusId: { userId: userId!, campusId } },
          update: {},
          create: { userId: userId!, campusId },
        });
        stats.userCampuses++;
      }

      // ---- 安全门禁：commit 前校验（users 非 RLS 表，用关联+唯一性断言）----
      // 用 touchedUserIds（本次实际处理的）而非 idmap.all（全部历史）：orphans 模式跳过历史已迁用户、
      // 不重补其 UserCampus，若用全量会误检历史遗留的 UserCampus 缺失（prod dept120 实测踩中）。
      // 正常全量模式下 touchedUserIds == 本次处理全部，与原 idmap.all 等价。
      const migratedIds = touchedUserIds;
      if (migratedIds.length > 0) {
        // 关联：本次迁入/复用用户必须全部有 UserCampus 关联到当前校区。
        // （不再断言 campusId 相等——跨校区复用用户主校区合法地保留在先迁校区，仅多挂当前校区）
        const linked = await tx.userCampus.count({ where: { userId: { in: migratedIds }, campusId } });
        if (linked < migratedIds.length) throw new Error(`关联校验失败：${migratedIds.length - linked} 个迁入用户未关联到 ${cfg.campusName}（事务已回滚）`);
        // 唯一性：迁入用户的 username 在库内无重复（partial unique 兜底）
        const dupRows = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM (
             SELECT username FROM users WHERE id = ANY($1) AND "deletedAt" IS NULL
             GROUP BY username HAVING COUNT(*) > 1
           ) t`, migratedIds);
        if (dupRows[0].n > 0) throw new Error(`唯一性校验失败：迁入用户存在 ${dupRows[0].n} 个重复 username（事务已回滚）`);
        console.log(`   ✅ 关联校验：迁入用户全部已关联 ${cfg.campusName}（UserCampus）`);
        console.log(`   ✅ 唯一性校验：迁入用户 username 无重复`);
      }
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新(含本营认领) ${stats.updated} / 跨校区复用 ${stats.attached} / 系统账号保护跳过 ${stats.protectedSkip}${orphansOnly ? ` / orphans 跳过已迁 ${stats.orphansSkip}` : ""} | 其中标记离职 ${stats.left} 人（旧库 status=1 或 deleted=1）| UserRole ${stats.userRoles} / UserCampus ${stats.userCampuses}`);
    if (conflicts.length) {
      console.log(`\nℹ 跨校区借用账号 → 复用（已补 idmap/UserCampus/角色；核心字段与主校区不动，由其本营校区维护）:`);
      conflicts.forEach((c) => console.log(`   - ${c}`));
    }

    // ---- 零静默丢弃（R3）：迁入但无角色的员工落人类可读 worklist ----
    if (noRoleUsers.length > 0) {
      const file = writeWorklist({
        phase: "02_users", topic: "no_role", target: opts.target, dept: opts.deptId,
        note: "迁入但反推不出任何角色的员工（登录后无菜单/权限）。请在系统设置→用户管理为其指派角色，或确认其为无需登录的历史/离职账号",
        header: ["昵称", "手机号", "本营校区", "旧用户ID", "新用户ID"],
        rows: noRoleUsers.map((u) => [u.nickname, u.mobile, u.isHome ? "是" : "否(借用)", u.oldId, u.newId]),
      });
      console.log(`\nℹ️ 无角色员工 ${noRoleUsers.length} 人已写人工核验工作表: ${file}`);
    }

    if (opts.apply) {
      idmap.save();
      console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（${idmap.fileName()}）`);
    } else {
      console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
