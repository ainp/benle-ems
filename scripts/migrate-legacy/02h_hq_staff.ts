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
 * 规则（2026-06-16 用户拍板「总部角色正名」：按岗位人工清单分角色，取代 06-15「一律 super_admin」）：
 *   旧库岗位字典(system_post)仅 4 类(董事长/项目经理/校长/普通员工)、且总部员工 post_ids 多为空，
 *   无法据字段推导「运营/财务」→ 角色映射只能按【username=手机号显式清单】（见 HQ_*_USERNAMES）。
 *   · 总部运营总监 / 超管 / 董事长（默认档）：super_admin + UserOrganization{HQ, hq_admin} + 全部直营 UserCampus。
 *       路线 X（用户拍板）：hq_admin 经 getEffectiveRoles 投影 super_admin + orgScopeAll 看全公司——运营总监
 *       与超管系统能力一致，差异仅界面徽标；org_count=1 基本单租户，风险极小。
 *   · 总部财务总监（HQ_FINANCE_USERNAMES）：finance + UserOrganization{HQ, hq_finance} + 全部直营 UserCampus。
 *       hq_finance 投影 finance 不提权；orgScopeAll 让财务看全盘（含加盟商财务，用户已确认接受）。
 *   · 林晓萍（HQ_TEACHER_USERNAMES）：teacher + 【不挂】HQ UserOrganization（避免误提权）+ 仅主校区斗门珠峰 UserCampus。
 *   · 主校区 campusId = 斗门珠峰校区(可空字段，仅 UI 默认；缺失兜底取首个直营校区)。
 *   · 密码：旧库 bcrypt $2a$ 原样。
 *
 *   自愈（增量重跑 / 从头重迁结果一致）：每人只保留目标主角色，deleteMany 删除受治理范围内的其它角色
 *   （MANAGED_ROLE_CODES：super_admin/finance/teacher/campus_admin/sales/receptionist）——把存量被 06-15
 *   误迁成 super_admin 的财务/teacher 收敛到正确角色；scopeRole / UserCampus 同样按目标态 upsert + deleteMany 自愈。
 *
 * 幂等 + 自愈（比 02e 更完善）：
 *   · 只复用同名【在职】账号(deletedAt=null)——绝不并入同名【离职】软删账号(否则在职员工被激活到离职号上、
 *     真员工无可用账号；对齐 02_users 在职分支)；无在职账号则新建。绝不碰已存在账号字段/密码。
 *   · 已存在账号也按目标态【治理】角色 / scopeRole / UserCampus（幂等 upsert + 自愈 deleteMany）。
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
// 旧库 status=0(在职)但实际已离职的总部员工——旧系统未同步 status，必须显式剔除（用户 2026-06-16 确认）。
//   不能靠「新库已有离职账号」来检测排除：db-reset 从头重迁后无任何阶段会建总部离职账号 → 检测失效会复活离职号。
const OFFBOARDED_USERNAMES = new Set([
  "13750035270", // 赖逸阳Nick（已离职，旧库 status 陈旧；排除以防被新建成在职 super_admin）
]);

// ── 总部岗位 → 角色映射（用户人工盘点 2026-06-16；旧库无岗位字段可推导，故按 username=手机号显式清单）──
const HQ_FINANCE_USERNAMES = new Set([ // 总部财务总监 → finance + hq_finance
  "13676043433", // 梁佩树Shure
  "18583742725", // 姚嘉莉Carrie
  "13727853302", // 李建芬Fun
]);
const HQ_TEACHER_USERNAMES = new Set([ // teacher（不隶属总部、仅主校区）
  "15989759331", // 林晓萍Lena
]);
// 其余在职总部员工（王丽英董事长 / 孙玮聪Bob 超管 / 8 名运营总监含孙玮聪 6051 第二号）→ 默认 super_admin + hq_admin

// 本脚本「治理」的总部岗位主角色全集：每人只保留其 targetRole，其余一律 deleteMany 自愈
//（把存量被 06-15 误迁成 super_admin 的财务/teacher、或残留杂角色 sales 等收敛掉）
const MANAGED_ROLE_CODES = ["super_admin", "finance", "teacher", "campus_admin", "sales", "receptionist"] as const;

type HqAssignment = {
  role: "super_admin" | "finance" | "teacher";   // 主角色（UserRole）
  scopeRole: "hq_admin" | "hq_finance" | null;    // 机构归属（UserOrganization.scopeRole）；null=不挂 HQ
  allCampuses: boolean;                            // true=挂全部 HQ 直营校区；false=仅主校区
};
function resolveHqAssignment(username: string): HqAssignment {
  if (HQ_FINANCE_USERNAMES.has(username)) return { role: "finance", scopeRole: "hq_finance", allCampuses: true };
  if (HQ_TEACHER_USERNAMES.has(username)) return { role: "teacher", scopeRole: null, allCampuses: false };
  return { role: "super_admin", scopeRole: "hq_admin", allCampuses: true };
}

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

  const candidates = rows.filter((r) => !EXCLUDE_USERNAMES.has(String(r.username)) && !OFFBOARDED_USERNAMES.has(String(r.username)));
  console.log(`\n总部在职(剔除测试号)候选 ${candidates.length} 人：`);
  for (const r of candidates) {
    if (!r.password) throw new Error(`旧库缺密码哈希：${r.username}`);
    const asg = resolveHqAssignment(String(r.username));
    const scopeLabel = asg.scopeRole ? `隶属总部(${asg.scopeRole})` : "不隶属总部";
    const campusLabel = asg.allCampuses ? "全部直营" : "仅主校区";
    console.log(`  - ${r.nickname}(${r.username})  旧库${Number(r.is_super) === 1 ? "super_admin" : "普通"} → ${asg.role} + ${scopeLabel} + ${campusLabel}`);
  }

  const idmap = new IdMapStore(opts.phase, opts.target, HQ_DEPT).load();
  const prisma = getPrisma(opts);
  const stats = { created: 0, reused: 0, protectedSkip: 0, userRoles: 0, rolesRemoved: 0, userCampuses: 0, userCampusesRemoved: 0, userOrgs: 0, userOrgsRemoved: 0 };
  const touched: { userId: string; asg: HqAssignment }[] = [];
  try {
    // 角色 code→id：目标主角色(super_admin/finance/teacher)必须已 seed；治理集其余缺失不阻断（仅用于 deleteMany 自愈）
    const roleRows = await prisma.role.findMany({ select: { id: true, code: true } });
    const roleByCode = new Map(roleRows.map((r) => [r.code, r.id]));
    for (const c of ["super_admin", "finance", "teacher"]) {
      if (!roleByCode.has(c)) throw new Error(`新系统 Role 缺 code=${c}（请先 seed 角色）`);
    }
    const managedRoleIds = MANAGED_ROLE_CODES.map((c) => roleByCode.get(c)).filter((id): id is string => !!id);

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
        const asg = resolveHqAssignment(username);
        const targetRoleId = roleByCode.get(asg.role)!;

        // 解析现有账号——02h 只迁【在职】总部员工，故只复用同名【在职】账号（deletedAt=null）：
        //   绝不并入同名【离职】软删账号，否则会把在职员工「激活」到离职号上 + 补角色/校区，而真在职员工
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
          stats.reused++; // 已存在：不碰账号字段/密码，仅下方按目标态治理角色 + scopeRole + UserCampus（自愈）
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
        touched.push({ userId, asg });

        // 主角色：upsert 目标角色（union upsert）
        await tx.userRole.upsert({
          where: { userId_roleId: { userId, roleId: targetRoleId } },
          update: {}, create: { userId, roleId: targetRoleId },
        });
        stats.userRoles++;
        // 自愈：删除治理范围内、非目标的其它角色（财务/teacher 不得残留 super_admin；杂角色 sales 等清掉）
        const removableRoleIds = managedRoleIds.filter((id) => id !== targetRoleId);
        if (removableRoleIds.length) {
          const del = await tx.userRole.deleteMany({ where: { userId, roleId: { in: removableRoleIds } } });
          stats.rolesRemoved += del.count;
        }

        // 机构归属 UserOrganization{HQ, scopeRole}：
        if (asg.scopeRole) {
          await tx.userOrganization.upsert({
            where: { userId_organizationId: { userId, organizationId: hqOrg.id } },
            update: { scopeRole: asg.scopeRole },
            create: { userId, organizationId: hqOrg.id, scopeRole: asg.scopeRole },
          });
          stats.userOrgs++;
        } else {
          // teacher：不隶属总部机构（挂 hq_* 即提权）；自愈清除存量误挂的 HQ UserOrganization
          const del = await tx.userOrganization.deleteMany({ where: { userId, organizationId: hqOrg.id } });
          stats.userOrgsRemoved += del.count;
        }

        // UserCampus：
        if (asg.allCampuses) {
          // 挂全部 HQ 直营校区（幂等 upsert，已存在账号也补挂 → 增量迁校区后自愈）
          for (const c of hqCampuses) {
            await tx.userCampus.upsert({
              where: { userId_campusId: { userId, campusId: c.id } },
              update: {}, create: { userId, campusId: c.id },
            });
            stats.userCampuses++;
          }
        } else {
          // teacher：仅主校区斗门珠峰；自愈删除该用户【所有非主校区】UserCampus（campusId≠主校区，不限 HQ 直营——
          // 彻底收敛到 1 条，防残留加盟/非直营校区导致「仅主校区」破功）
          await tx.userCampus.upsert({
            where: { userId_campusId: { userId, campusId: mainCampusId } },
            update: {}, create: { userId, campusId: mainCampusId },
          });
          stats.userCampuses++;
          const del = await tx.userCampus.deleteMany({ where: { userId, campusId: { not: mainCampusId } } });
          stats.userCampusesRemoved += del.count;
        }
      }

      // ---- 安全门禁：commit 前校验（按 assignment 分类） ----
      if (touched.length) {
        const allCampusIds = touched.filter((t) => t.asg.allCampuses).map((t) => t.userId);
        const mainOnlyIds = touched.filter((t) => !t.asg.allCampuses).map((t) => t.userId);
        const hqOrgUsers = touched.filter((t) => t.asg.scopeRole);
        const noHqOrgIds = touched.filter((t) => !t.asg.scopeRole).map((t) => t.userId);

        // 1. allCampuses 用户必须挂满【全部 HQ 直营校区】
        if (allCampusIds.length) {
          const expect = allCampusIds.length * hqCampuses.length;
          const linked = await tx.userCampus.count({
            where: { userId: { in: allCampusIds }, campusId: { in: hqCampuses.map((c) => c.id) } },
          });
          if (linked < expect) {
            throw new Error(`UserCampus 门禁失败：期望 ${expect}（${allCampusIds.length}人 × ${hqCampuses.length}直营校区），实际 ${linked}（事务回滚）`);
          }
        }
        // 2. 仅主校区用户（teacher）必须【恰好】只挂主校区一条——总 UserCampus 数==人数(无任何多余,不限直营) 且全是主校区
        if (mainOnlyIds.length) {
          const totalLinked = await tx.userCampus.count({ where: { userId: { in: mainOnlyIds } } });
          const mainLinked = await tx.userCampus.count({ where: { userId: { in: mainOnlyIds }, campusId: mainCampusId } });
          if (mainLinked !== mainOnlyIds.length || totalLinked !== mainOnlyIds.length) {
            throw new Error(`UserCampus 门禁失败：${mainOnlyIds.length} 个 teacher 应人均恰好挂主校区 1 条，实际总 ${totalLinked} 条(其中主校区 ${mainLinked})（事务回滚）`);
          }
        }
        // 3. scopeRole≠null 用户必须挂对应 HQ UserOrganization（scopeRole 精确匹配）
        if (hqOrgUsers.length) {
          const orgs = await tx.userOrganization.findMany({
            where: { userId: { in: hqOrgUsers.map((t) => t.userId) }, organizationId: hqOrg.id },
            select: { userId: true, scopeRole: true },
          });
          const orgScopeByUser = new Map(orgs.map((o) => [o.userId, o.scopeRole]));
          for (const t of hqOrgUsers) {
            const actual = orgScopeByUser.get(t.userId);
            if (actual !== t.asg.scopeRole) {
              throw new Error(`UserOrganization 门禁失败：${t.userId} scopeRole 期望 ${t.asg.scopeRole} 实际 ${actual ?? "无"}（事务回滚）`);
            }
          }
        }
        // 4. teacher（scopeRole=null）不得挂任何 HQ UserOrganization（防提权）
        if (noHqOrgIds.length) {
          const leak = await tx.userOrganization.count({ where: { userId: { in: noHqOrgIds }, organizationId: hqOrg.id } });
          if (leak > 0) throw new Error(`UserOrganization 门禁失败：${leak} 个不应隶属总部的用户(teacher)仍挂 HQ UserOrg（事务回滚）`);
        }
        // 5. 主角色门禁：每人持有目标角色 + 不残留治理范围内的其它角色（财务/teacher 不得带 super_admin）
        const allTouchedIds = touched.map((t) => t.userId);
        const heldRoles = await tx.userRole.findMany({
          where: { userId: { in: allTouchedIds }, roleId: { in: managedRoleIds } },
          select: { userId: true, roleId: true },
        });
        const heldByUser = new Map<string, Set<string>>();
        for (const hr of heldRoles) {
          let set = heldByUser.get(hr.userId);
          if (!set) { set = new Set(); heldByUser.set(hr.userId, set); }
          set.add(hr.roleId);
        }
        for (const t of touched) {
          const held = heldByUser.get(t.userId) ?? new Set<string>();
          const targetId = roleByCode.get(t.asg.role)!;
          if (!held.has(targetId)) throw new Error(`主角色门禁失败：${t.userId} 缺目标角色 ${t.asg.role}（事务回滚）`);
          const extra = [...held].filter((id) => id !== targetId);
          if (extra.length) throw new Error(`主角色门禁失败：${t.userId} 残留 ${extra.length} 个非目标受治理角色（期望仅 ${t.asg.role}，事务回滚）`);
        }
        // 6. 唯一性：在职 username 无重复
        const dup = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM (
             SELECT username FROM users WHERE id = ANY($1) AND "deletedAt" IS NULL
             GROUP BY username HAVING COUNT(*) > 1
           ) t`, allTouchedIds);
        if (dup[0].n > 0) throw new Error(`唯一性门禁失败：迁入用户存在 ${dup[0].n} 个重复 username（事务回滚）`);

        console.log(`   ✅ 门禁：运营/超管/财务 ${allCampusIds.length} 人挂满 ${hqCampuses.length} 直营 + scopeRole 匹配；teacher ${mainOnlyIds.length} 人仅主校区且不隶属总部；username 无重复`);
      }
    });

    console.log(`\n统计: 新建 ${stats.created} / 复用 ${stats.reused} / 保护跳过 ${stats.protectedSkip} | UserRole +${stats.userRoles}/-${stats.rolesRemoved} / UserCampus +${stats.userCampuses}/-${stats.userCampusesRemoved} / UserOrg(HQ) +${stats.userOrgs}/-${stats.userOrgsRemoved}`);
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
