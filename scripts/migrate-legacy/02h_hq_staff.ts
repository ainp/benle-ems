/**
 * 02h_hq_staff - 总部(dept=100)员工迁移（org 根，非校区）
 *
 * 取代 02e_emit_hq_admins_sql.ts 的「一次性 SQL 生成 + 手动 psql」方案，ETL 化为编排器一等阶段：
 *   migrate-all 主链全部校区跑完后【自动收口】——此刻全部 HQ 直营校区已建，UserCampus 可挂全。
 *   根因：总部员工 dept_id=100 是 org 根(非校区)，装不进 campus-config / migrate-campus 的 `--dept=N`
 *   校区模型，且【零业务引用】(不挂订单/班级/线索) → 不会被任何校区主链的业务并集捞入 → 必须独立收口。
 *   第二轮从头重迁时 02e 游离在编排器外没人记得跑 → 总部在职员工整批漏迁（dev Phase C 实测漏 8 人）。
 *
 * 范围（用户决策 2026-06-14）：仅迁【在职】(status=0 且 deleted=0)总部员工，剔除测试占位号。
 *   离职总部员工零业务引用、迁入即死数据，且含 newobject/admin123 测试垃圾号 → 一律不迁。
 *   （与 02_users「离职也迁+标记归属」语义不同：校区销售/老师的离职账号要承接历史订单/班级归属，
 *    总部岗位无此引用，故此处仅在职。）
 *
 * 规则（2026-06-15 用户拍板「总部机构归属正名」：总部员工一律 = 总部超管）：
 *   · 角色：总部在职员工【一律 super_admin】（旧库非 super 的 3 人也提权——见下「为何取消 campus_admin 分支」）。
 *   · 机构归属：挂 UserOrganization{org=HQ, scopeRole=hq_admin} —— 让员工【显式隶属总部】
 *       （界面「管理校区」列据此显示「总部」徽标；orgScopeAll=true bypass RLS，配合 super_admin 主角色看全公司）。
 *   · 主校区 campusId = 斗门珠峰校区(可空字段，仅 UI 默认；缺失兜底取首个直营校区)。
 *   · UserCampus：仍挂【全部 HQ 直营校区】(super_admin scope=all 本无视 campusIds，保留兼容/可读性)。
 *   · 密码：旧库 bcrypt $2a$ 原样。
 *
 *   为何取消 campus_admin 分支：旧版把旧库非 super 的总部员工迁成 campus_admin + 挂全直营，
 *   造成「管理一堆校区却不隶属总部」的语义错位（用户反馈）。现统一为 super_admin，并对存量
 *   误挂的 campus_admin role 做移除（deleteMany），使【增量自愈】与【从头重迁】结果一致。
 *
 * 幂等 + 自愈（比 02e 更完善）：
 *   · 只复用同名【在职】账号(deletedAt=null)——绝不并入同名【离职】软删账号(否则在职员工被激活到离职号上+补super_admin/校区、真员工无可用账号；对齐 02_users 在职分支)；无在职账号则新建。绝不碰已存在账号字段/密码。
 *   · 已存在账号也【补挂当前全部 HQ 直营校区】UserCampus(幂等 upsert) → 支持「增量迁校区后再跑自动补挂新校区」。
 *   · SEED_PROTECTED(admin) 一律保护跳过，并清除历史 idmap 污染。
 *
 *   npx tsx scripts/migrate-legacy/02h_hq_staff.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/02h_hq_staff.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/02h_hq_staff.ts --prod --apply  # 写 prod（先开隧道+设 PROD_DIRECT_URL）
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, SEED_PROTECTED_USERNAMES,
} from "./lib/etl";

const HQ_DEPT = 100;
const MAIN_CAMPUS_NAME = "斗门珠峰校区"; // 主校区（可空字段，仅 UI 默认值）
const EXCLUDE_USERNAMES = new Set(["00000000000", "66666666666"]); // 测试/占位号（与 02e 一致）

async function main() {
  // 总部恒 dept=100（org 根，非校区，不走 campus-config）；禁止传 --dept 防误用
  const deptArg = process.argv.find((a) => a.startsWith("--dept="));
  if (deptArg && deptArg !== `--dept=${HQ_DEPT}`) {
    console.error(`❌ 02h_hq_staff 固定迁总部 dept=${HQ_DEPT}（org 根/非校区），无需也不可传 ${deptArg}`);
    process.exit(1);
  }
  // 固定 deptId=100：用于 idmap 文件名(.d100) / prod 备份 tag(d100) / banner 显示
  const opts = { ...parseEtlOptions("02h_hq_staff"), deptId: HQ_DEPT };
  banner(opts);
  ensureProdBackup(opts);

  // ---- 旧库：总部在职员工 + 密码 + super_admin 标记（单次查询）----
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(`
    SELECT su.id, su.username, su.password, su.nickname, su.mobile, su.email, su.avatar,
      EXISTS(
        SELECT 1 FROM system_user_role ur JOIN system_role sr ON sr.id=ur.role_id
        WHERE ur.user_id=su.id AND ur.deleted=0 AND sr.deleted=0 AND sr.code='super_admin'
      ) AS is_super
    FROM system_users su
    WHERE su.dept_id=${HQ_DEPT} AND su.tenant_id=1 AND su.status=0 AND (su.deleted+0)=0
    ORDER BY su.id`);
  await legacy.end();

  const candidates = rows.filter((r) => !EXCLUDE_USERNAMES.has(String(r.username)));
  console.log(`\n总部在职(剔除测试号)候选 ${candidates.length} 人：`);
  for (const r of candidates) {
    if (!r.password) throw new Error(`旧库缺密码哈希：${r.username}`);
    console.log(`  - ${r.nickname}(${r.username})  旧库${Number(r.is_super) === 1 ? "super_admin" : "普通"} → super_admin + 隶属总部(hq_admin)`);
  }

  const idmap = new IdMapStore(opts.phase, opts.target, HQ_DEPT).load();
  const prisma = getPrisma(opts);
  const stats = { created: 0, reused: 0, protectedSkip: 0, userRoles: 0, userCampuses: 0, userOrgs: 0, campusAdminRemoved: 0 };
  const touchedUserIds: string[] = [];
  try {
    // 角色 code→id（super_admin / campus_admin 必须已 seed）
    const roleRows = await prisma.role.findMany({ select: { id: true, code: true } });
    const roleByCode = new Map(roleRows.map((r) => [r.code, r.id]));
    if (!roleByCode.has("super_admin")) throw new Error(`新系统 Role 缺 code=super_admin（请先 seed 角色）`);
    // campus_admin role 仅用于「移除存量误挂」（见循环内 deleteMany），缺失不阻断

    // HQ 直营校区（UserCampus 挂载范围）：先取 HQ org，再按 organizationId 查直营校区（不依赖 Prisma 关系名）
    const hqOrg = await prisma.organization.findUnique({ where: { code: "HQ" }, select: { id: true, type: true } });
    if (!hqOrg) throw new Error("未找到 HQ org（请先迁直营校区 01_org_campus / 或 seed 建总部）");
    if (hqOrg.type !== "direct") throw new Error(`HQ org.type=${hqOrg.type}（应为 direct）`);
    const hqCampuses = await prisma.campus.findMany({
      where: { organizationId: hqOrg.id, deletedAt: null }, select: { id: true, name: true },
    });
    if (hqCampuses.length === 0) {
      throw new Error("未找到任何 HQ 直营校区（请先迁直营校区 01_org_campus）→ 防漏挂 UserCampus");
    }
    const mainCampus = hqCampuses.find((c) => c.name === MAIN_CAMPUS_NAME);
    const mainCampusId = mainCampus?.id ?? hqCampuses[0].id; // 主校区缺失兜底取首个直营
    console.log(`\nHQ 直营校区 ${hqCampuses.length} 个；主校区=${mainCampus?.name ?? hqCampuses[0].name}（${mainCampusId}）`);

    // 种子/系统账号真实 id（保护其绝不被迁移写入/链接）
    const protectedUserIds = new Set(
      (await prisma.user.findMany({
        where: { username: { in: [...SEED_PROTECTED_USERNAMES] }, deletedAt: null }, select: { id: true },
      })).map((u) => u.id)
    );

    await runInTx(prisma, opts, async (tx) => {
      for (const r of candidates) {
        const oldId = String(r.id);
        const username = String(r.username);
        // 种子账号保护：旧库若有同名(如 admin)，绝不迁移/覆盖，清除历史 idmap 污染
        if (SEED_PROTECTED_USERNAMES.has(username)) {
          if (idmap.delete("user", oldId)) console.log(`   🧹 清除 idmap 污染: user[${oldId}]（种子账号 ${username}）`);
          stats.protectedSkip++;
          continue;
        }
        const roleCode = "super_admin"; // 总部员工一律「总部超管」（取消 campus_admin 分支，旧库非 super 的也提权）

        // 解析现有账号——02h 只迁【在职】总部员工，故只复用同名【在职】账号（deletedAt=null）：
        //   绝不并入同名【离职】软删账号，否则会把在职员工「激活」到离职号上 + 补 super_admin/校区，而真在职员工
        //   反而无可用在职账号（对齐 02_users 在职分支；赖逸阳同名离职+在职已踩过，Codex stop-time 二修）。
        //   无在职账号则下方新建在职——同名离职账号代表此人过往离职记录、与在职并存合法（username partial-unique 仅约束 deletedAt=null）。
        let userId: string | undefined = idmap.get("user", oldId);
        // idmap 命中也须确认账号仍在职（运营可能已离职该账号；02h 只复用在职，绝不激活离职号）
        if (userId) {
          const cur = await tx.user.findUnique({ where: { id: userId }, select: { deletedAt: true } });
          if (!cur || cur.deletedAt !== null) userId = undefined;
        }
        if (!userId) {
          const existing = await tx.user.findFirst({ where: { username, deletedAt: null }, select: { id: true } });
          if (existing) userId = existing.id;
        }
        // 解析命中种子/系统账号（idmap 历史污染）→ 清除并跳过
        if (userId && protectedUserIds.has(userId)) {
          if (idmap.delete("user", oldId)) console.log(`   🧹 清除 idmap 污染: user[${oldId}]→${userId}（解析到种子/系统账号）`);
          stats.protectedSkip++;
          continue;
        }

        if (userId) {
          stats.reused++; // 已存在：不碰账号字段/密码，仅下方补角色 + UserCampus（自愈补挂）
        } else {
          const created = await tx.user.create({
            data: {
              username,
              passwordHash: String(r.password), // $2a$ 原样
              nickname: String(r.nickname || username),
              avatar: (r.avatar as string) || null,
              email: (r.email as string) || null,
              mobile: (r.mobile as string) || null,
              campusId: mainCampusId, // 主校区=斗门珠峰（可空，UI 默认）
              status: 1,
            },
          });
          userId = created.id;
          stats.created++;
        }
        idmap.set("user", oldId, userId);
        touchedUserIds.push(userId);

        // 角色：确保 super_admin（union upsert）
        await tx.userRole.upsert({
          where: { userId_roleId: { userId, roleId: roleByCode.get(roleCode)! } },
          update: {}, create: { userId, roleId: roleByCode.get(roleCode)! },
        });
        stats.userRoles++;

        // 移除存量 campus_admin 角色：旧库迁来的非 super 总部员工原被迁成 campus_admin，本次统一
        // 提权超管；删后只剩 super_admin → 让「增量自愈」与「从头重迁」结果一致（避免双角色并存）。
        const campusAdminRoleId = roleByCode.get("campus_admin");
        if (campusAdminRoleId) {
          const del = await tx.userRole.deleteMany({ where: { userId, roleId: campusAdminRoleId } });
          stats.campusAdminRemoved += del.count;
        }

        // 机构归属：显式隶属总部 UserOrganization{HQ, hq_admin}（幂等 upsert）。
        // 修旧版漏挂根因——总部员工此前只挂校区不挂机构，界面无法显示「总部」、数据上不隶属总部。
        await tx.userOrganization.upsert({
          where: { userId_organizationId: { userId, organizationId: hqOrg.id } },
          update: { scopeRole: "hq_admin" },
          create: { userId, organizationId: hqOrg.id, scopeRole: "hq_admin" },
        });
        stats.userOrgs++;

        // UserCampus：挂全部 HQ 直营校区（幂等 upsert，已存在账号也补挂 → 增量迁校区后自愈）
        for (const c of hqCampuses) {
          await tx.userCampus.upsert({
            where: { userId_campusId: { userId, campusId: c.id } },
            update: {}, create: { userId, campusId: c.id },
          });
          stats.userCampuses++;
        }
      }

      // ---- 安全门禁：commit 前校验 ----
      if (touchedUserIds.length) {
        // 关联：每个处理过的用户必须挂满【全部 HQ 直营校区】
        const expect = touchedUserIds.length * hqCampuses.length;
        const linked = await tx.userCampus.count({
          where: { userId: { in: touchedUserIds }, campusId: { in: hqCampuses.map((c) => c.id) } },
        });
        if (linked < expect) {
          throw new Error(`UserCampus 门禁失败：期望 ${expect}（${touchedUserIds.length}人 × ${hqCampuses.length}直营校区），实际 ${linked}（事务回滚）`);
        }
        // 关联：每个处理过的用户必须挂总部 UserOrganization（显式隶属总部）
        const orgLinked = await tx.userOrganization.count({
          where: { userId: { in: touchedUserIds }, organizationId: hqOrg.id },
        });
        if (orgLinked < touchedUserIds.length) {
          throw new Error(`UserOrganization 门禁失败：期望 ${touchedUserIds.length} 人挂总部(HQ)，实际 ${orgLinked}（事务回滚）`);
        }
        // 唯一性：在职 username 无重复
        const dup = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM (
             SELECT username FROM users WHERE id = ANY($1) AND "deletedAt" IS NULL
             GROUP BY username HAVING COUNT(*) > 1
           ) t`, touchedUserIds);
        if (dup[0].n > 0) throw new Error(`唯一性门禁失败：迁入用户存在 ${dup[0].n} 个重复 username（事务回滚）`);
        console.log(`   ✅ 关联门禁：${touchedUserIds.length} 人全部挂满 ${hqCampuses.length} 个 HQ 直营校区 + 隶属总部(HQ)`);
        console.log(`   ✅ 唯一性门禁：迁入用户 username 无重复`);
      }
    });

    console.log(`\n统计: 新建 ${stats.created} / 复用已存在 ${stats.reused} / 系统账号保护跳过 ${stats.protectedSkip} | UserRole ${stats.userRoles}(移除 campus_admin ${stats.campusAdminRemoved}) / UserCampus ${stats.userCampuses} / UserOrg(HQ) ${stats.userOrgs}`);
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
