/**
 * 02_users - Phase 2：用户 + 角色 + 多校区关联
 *
 * 范围（用户确认）：dept=114 ∪ 斗门珠峰业务引用的用户 ∪ 校区负责人 = 并集（约 24 人）。
 * 角色（用户确认）：旧 system_role/post 失真，从【业务行为】反推：
 *   classes_teacher→teacher / order.seller·leads.sales·telemarketing·marketer·sub→sales /
 *   leads.receptionist→receptionist / dept.leader→campus_admin / system_role.super_admin→super_admin。
 * 主校区（用户确认）：全部 campusId=斗门珠峰114 + UserCampus 关联 114（跨校区服务者也并入）。
 * 密码 $2a$ 原样迁移。username 撞现有账号 → 跳过保护（不覆盖 seed admin），日志列出。
 *
 *   npx tsx scripts/migrate-legacy/02_users.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/02_users.ts --prod --apply  # 写 prod（先开隧道+设 PROD_DIRECT_URL）
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import type { Connection } from "mysql2/promise";

// DEPT 改由 main 内 opts.deptId 提供（--dept 参数化）
const mapStatus = (s: number) => (Number(s) === 0 ? 1 : 0); // 旧 0正常→新 1启用

/** 查一列 bigint id 集合 */
async function queryIds(conn: Connection, sql: string): Promise<number[]> {
  const [rows] = await conn.query<any[]>(sql);
  return rows.map((r) => r.uid).filter((x) => x != null).map(Number);
}

async function main() {
  const opts = parseEtlOptions("02_users");
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const DEPT = opts.deptId;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const skeleton = idmap.loadFrom("01_org_campus");
  const campusId = skeleton.dept?.[String(DEPT)];
  const orgId = skeleton.org?.[cfg.orgCode];
  if (!campusId || !orgId) throw new Error("缺 Phase 1 idmap（org HQ / dept 114）→ 请先跑 01_org_campus --apply");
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
  (await queryIds(legacy, `SELECT id uid FROM system_users WHERE dept_id=${DEPT} AND tenant_id=1 AND deleted=0`)).forEach((i) => idSet.add(i));
  [...teacherIds, ...salesIds, ...receptionistIds].forEach((i) => idSet.add(i));
  if (leaderId) idSet.add(leaderId);
  console.log(`\n并集用户数 = ${idSet.size}（dept114 ∪ 业务引用 ∪ 校区负责人）`);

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
    `SELECT id, username, password, nickname, email, mobile, avatar, status, dept_id
     FROM system_users WHERE id IN (${ids}) AND deleted=0 ORDER BY id`);
  await legacy.end();

  // 角色分布预览
  const roleCount: Record<string, number> = {};
  let noRole = 0;
  for (const u of users) {
    const rs = reverseRoles(Number(u.id));
    if (rs.length === 0) noRole++;
    rs.forEach((c) => (roleCount[c] = (roleCount[c] || 0) + 1));
  }
  console.log("角色反推分布:", JSON.stringify(roleCount), `| 无角色 ${noRole} 人`);

  const prisma = getPrisma(opts);
  const stats = { created: 0, updated: 0, skippedConflict: 0, userRoles: 0, userCampuses: 0 };
  const conflicts: string[] = [];
  try {
    // 新系统 Role code→id
    const roleRows = await prisma.role.findMany({ select: { id: true, code: true } });
    const roleByCode = new Map(roleRows.map((r) => [r.code, r.id]));
    for (const c of ["super_admin", "campus_admin", "sales", "teacher", "receptionist", "finance"]) {
      if (!roleByCode.has(c)) throw new Error(`新系统 Role 缺 code=${c}（请先 seed 角色）`);
    }

    await runInTx(prisma, opts, async (tx) => {
      for (const u of users) {
        const oldId = String(u.id);
        const username = String(u.username);
        const roles = reverseRoles(Number(u.id));

        let newUserId = idmap.get("user", oldId);
        if (!newUserId) {
          // 幂等/保护：username 撞现有账号（非本次迁移）→ 跳过，绝不覆盖现有账号（如 seed admin）
          const existing = await tx.user.findFirst({ where: { username, deletedAt: null }, select: { id: true } });
          if (existing) {
            conflicts.push(`${username}(${u.nickname || ""}) → 已存在 user ${existing.id}`);
            stats.skippedConflict++;
            continue;
          }
        }

        const data = {
          username,
          passwordHash: String(u.password), // $2a$ 原样
          nickname: String(u.nickname || username),
          avatar: (u.avatar as string) || null,
          email: (u.email as string) || null,
          mobile: (u.mobile as string) || null,
          campusId, // 决策 C：全部主校区=斗门珠峰
          status: mapStatus(u.status),
        };

        let user;
        if (newUserId) {
          user = await tx.user.update({ where: { id: newUserId }, data });
          stats.updated++;
        } else {
          user = await tx.user.create({ data });
          stats.created++;
        }
        idmap.set("user", oldId, user.id);

        // UserRole（幂等：先删本用户角色再建，保证与反推一致）
        await tx.userRole.deleteMany({ where: { userId: user.id } });
        for (const code of roles) {
          await tx.userRole.create({ data: { userId: user.id, roleId: roleByCode.get(code)! } });
          stats.userRoles++;
        }

        // UserCampus（user ↔ 114，幂等 upsert）
        await tx.userCampus.upsert({
          where: { userId_campusId: { userId: user.id, campusId } },
          update: {},
          create: { userId: user.id, campusId },
        });
        stats.userCampuses++;
      }

      // ---- 安全门禁：commit 前校验（users 非 RLS 表，用归属+唯一性断言）----
      const migratedIds = Object.values(idmap.all("user"));
      if (migratedIds.length > 0) {
        // 归属：本次迁入用户 campusId 必须全部 = 114
        const wrongCampus = await tx.user.count({
          where: { id: { in: migratedIds }, campusId: { not: campusId } },
        });
        if (wrongCampus > 0) throw new Error(`归属校验失败：${wrongCampus} 个迁入用户 campusId != ${cfg.campusName}（事务已回滚）`);
        // 唯一性：迁入用户的 username 在库内无重复（partial unique 兜底）
        const dupRows = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM (
             SELECT username FROM users WHERE id = ANY($1) AND "deletedAt" IS NULL
             GROUP BY username HAVING COUNT(*) > 1
           ) t`, migratedIds);
        if (dupRows[0].n > 0) throw new Error(`唯一性校验失败：迁入用户存在 ${dupRows[0].n} 个重复 username（事务已回滚）`);
        console.log(`   ✅ 归属校验：迁入用户 campusId 全部=${cfg.campusName}`);
        console.log(`   ✅ 唯一性校验：迁入用户 username 无重复`);
      }
    });

    console.log(`\n统计: 新建 ${stats.created} / 更新 ${stats.updated} / 冲突跳过 ${stats.skippedConflict} | UserRole ${stats.userRoles} / UserCampus ${stats.userCampuses}`);
    if (conflicts.length) {
      console.log(`\n⚠ username 冲突（跳过保护，需人工决策是否复用现有账号）:`);
      conflicts.forEach((c) => console.log(`   - ${c}`));
    }
    if (opts.apply) {
      idmap.save();
      console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（_idmap/${opts.phase}.${opts.target}.json）`);
    } else {
      console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
