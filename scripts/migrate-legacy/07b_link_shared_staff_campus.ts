/**
 * 07b_link_shared_staff_campus - 共享员工补挂校区授权（02_users username 冲突遗留收尾）
 *
 * 背景（lessons / plan §七）：02_users 跑某校区 N 时用独立 idmap(.dN)，对 username 已被
 *   其他已迁校区（如珠峰 114）账号占用的「跨校区共享员工」走"跳过保护"——账号在新库**已存在**
 *   （别校区迁移建的），但**未挂 N 的 UserCampus** → 这些员工在系统里看不到/操作不了 N 的数据。
 *   井岸 113 实测 17 个（teacher/sales，详见 _explore/00p）。seed admin 不在此列（非手机号 username，排除）。
 *
 * 本脚本：纯收尾，**只新增 UserCampus(共享员工 → N 校区)**，不建账号、不改账号字段、不碰角色
 *   （共享员工的全局角色在别校区迁移时已建，teacher/sales 跨校区同义）。幂等 upsert。
 *
 * 判据（纯旧库 idSet 交集，dev/prod 都准、不受 idmap 漂移干扰）：N idSet 中**同旧 id 也出现在
 *   其他已迁校区 idSet** 的 user（跨校区共享员工），且 username 为纯手机号（排除 admin 等 seed）。
 *   这些员工新库账号已存在（别校区或 N 迁移建的同一人），本脚本只确保其挂到 N 的 UserCampus（幂等）。
 *
 *   npx tsx scripts/migrate-legacy/07b_link_shared_staff_campus.ts --dept=113                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/07b_link_shared_staff_campus.ts --dept=113 --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/07b_link_shared_staff_campus.ts --dept=113 --prod --apply  # 写 prod
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import type { Connection } from "mysql2/promise";

// 已迁校区（与 campus-config 登记一致）；判定共享员工时 N 与"其余已迁校区"取交集
const MIGRATED_DEPTS = [114, 122, 113];

/** 复刻 02_users idSet：dept用户 ∪ teacher ∪ sales ∪ receptionist ∪ leader（返回 旧id→username） */
async function buildIdSetWithName(conn: Connection, dept: number): Promise<Map<number, string>> {
  const ids = new Set<number>();
  const push = async (sql: string) => {
    const [rows] = await conn.query<any[]>(sql);
    rows.forEach((r) => { const v = Number(r.uid); if (v) ids.add(v); });
  };
  await push(`SELECT id uid FROM system_users WHERE dept_id=${dept} AND tenant_id=1 AND deleted=0`);
  await push(`SELECT DISTINCT ct.user_id uid FROM classes_teacher ct
     JOIN classes_info ci ON ci.id=ct.classes_id WHERE ci.dept_id=${dept} AND ct.deleted=0`);
  await push(`SELECT DISTINCT seller_id uid FROM trade_order WHERE dept_id=${dept} AND deleted=0
     UNION SELECT DISTINCT sales_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
     UNION SELECT DISTINCT sales_sub_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
     UNION SELECT DISTINCT telemarketing_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0
     UNION SELECT DISTINCT marketer_user_id FROM marketing_leads WHERE campus_id=${dept} AND deleted=0`);
  await push(`SELECT DISTINCT receptionist_user_id uid FROM marketing_leads WHERE campus_id=${dept} AND deleted=0`);
  const [[d]] = await conn.query<any[]>(`SELECT leader_user_id uid FROM system_dept WHERE id=${dept}`);
  if (d?.uid) ids.add(Number(d.uid));

  if (ids.size === 0) return new Map();
  const [users] = await conn.query<any[]>(
    `SELECT id, username, nickname FROM system_users WHERE id IN (${[...ids].join(",")}) AND deleted=0`);
  return new Map(users.map((u) => [Number(u.id), String(u.username)]));
}

async function main() {
  const opts = parseEtlOptions("07b_shared_staff");
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const N = opts.deptId;

  // campusN：01_org_campus idmap（本 dept 后缀）→ dept[N]
  const orgSk = new IdMapStore("01_org_campus", opts.target, N).load().loadFrom("01_org_campus");
  const campusN = orgSk.dept?.[String(N)];
  if (!campusN) throw new Error(`缺 01_org_campus idmap 的 dept[${N}]（请先迁 ${cfg.campusName}）`);

  // 旧库：N idSet（旧id→username）+ 其余已迁校区 idSet（仅旧id，判跨校区共享）
  const legacy = await getLegacyConn();
  const idSet = await buildIdSetWithName(legacy, N);
  const otherIds = new Set<number>();
  for (const d of MIGRATED_DEPTS) {
    if (d === N) continue;
    for (const oid of (await buildIdSetWithName(legacy, d)).keys()) otherIds.add(oid);
  }
  await legacy.end();
  console.log(`\n${cfg.campusName} dept=${N}: idSet=${idSet.size} | campusId=${campusN} | 其余已迁校区 idSet 并集=${otherIds.size}`);

  const prisma = getPrisma(opts);
  const stats = { candidates: 0, linked: 0, alreadyLinked: 0, notFound: 0, skipNonMobile: 0 };
  const detail: any[] = [];
  try {
    // 校验 campus 真实存在（防 idmap 漂移）
    const campusRow = await prisma.campus.findUnique({ where: { id: campusN }, select: { id: true, name: true } });
    if (!campusRow) throw new Error(`campusId=${campusN} 在新库不存在（idmap 漂移？）`);

    // 识别共享员工：N idSet 中同旧 id 也在其余已迁校区 idSet（跨校区共享）+ username 手机号 + 新库账号存在
    const candidates: { userId: string; username: string; nickname: string }[] = [];
    for (const [oldId, username] of idSet) {
      if (!otherIds.has(oldId)) continue; // 仅 N 专属、非跨校区共享 → 02_users 已正常建并挂 UserCampus
      if (!/^\d{6,}$/.test(username)) { stats.skipNonMobile++; continue; } // 排除 admin 等非手机号 seed
      const existing = await prisma.user.findFirst({ where: { username, deletedAt: null }, select: { id: true, nickname: true } });
      if (!existing) { stats.notFound++; continue; }
      candidates.push({ userId: existing.id, username, nickname: existing.nickname ?? "" });
    }
    stats.candidates = candidates.length;
    console.log(`→ 跨校区共享员工候选 ${candidates.length} 个（同旧id 跨校区 + 手机号 username + 新库账号存在）`);

    await runInTx(prisma, opts, async (tx) => {
      for (const c of candidates) {
        const exist = await tx.userCampus.findUnique({
          where: { userId_campusId: { userId: c.userId, campusId: campusN } }, select: { id: true },
        });
        if (exist) { stats.alreadyLinked++; detail.push({ ...c, 状态: "已挂" }); continue; }
        await tx.userCampus.create({ data: { userId: c.userId, campusId: campusN } });
        stats.linked++; detail.push({ ...c, 状态: "新挂" });
      }

      // 门禁：候选员工与 N 的 UserCampus 必须全部建立（且 campusId 正确）
      if (candidates.length) {
        const userIds = candidates.map((c) => c.userId);
        const linkedCount = await tx.userCampus.count({ where: { userId: { in: userIds }, campusId: campusN } });
        if (linkedCount !== candidates.length) {
          throw new Error(`门禁失败：候选 ${candidates.length} 个，实际挂 ${cfg.campusName} UserCampus ${linkedCount} 个（事务回滚）`);
        }
        console.log(`   ✅ 门禁：${candidates.length} 个共享员工全部挂 ${cfg.campusName}(campusId=${campusN}) UserCampus`);
      }
    });

    console.log(`\n明细:`);
    console.table(detail);
    console.log(`统计: 候选 ${stats.candidates} | 新挂 ${stats.linked} | 已挂(幂等) ${stats.alreadyLinked} | 账号未找到 ${stats.notFound} | 排除非手机号 ${stats.skipNonMobile}`);
    if (!opts.apply) console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
    else console.log(`\n✅ 已写入 ${opts.target}：${cfg.campusName} 共享员工 UserCampus 补挂完成。`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 失败:", e.message); process.exit(1); });
