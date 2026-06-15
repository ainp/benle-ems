/**
 * 一次性只读探查：旧库总部(dept=100)员工分布 + dev 当前漏迁情况
 *   npx tsx scripts/migrate-legacy/_explore/00_hq_staff_audit.ts
 * 仅 SELECT（旧库只读 + dev 只读），不写任何库。
 */
import { getLegacyConn } from "../lib/etl";
import { PrismaClient } from "@prisma/client";

const EXCLUDE = new Set(["00000000000", "66666666666"]); // 测试/占位号（与 02e 一致）

async function main() {
  const legacy = await getLegacyConn();
  const [rows] = await legacy.query<any[]>(`
    SELECT su.id, su.username, su.nickname, su.status, (su.deleted+0) deleted, su.login_date,
      EXISTS(
        SELECT 1 FROM system_user_role ur JOIN system_role sr ON sr.id=ur.role_id
        WHERE ur.user_id=su.id AND ur.deleted=0 AND sr.deleted=0 AND sr.code='super_admin'
      ) AS is_super
    FROM system_users su
    WHERE su.dept_id=100 AND su.tenant_id=1
    ORDER BY su.id`);
  await legacy.end();

  const all = rows.filter((r) => !EXCLUDE.has(String(r.username)));
  const test = rows.filter((r) => EXCLUDE.has(String(r.username)));
  const active = all.filter((r) => Number(r.status) === 0 && Number(r.deleted) === 0);
  const left = all.filter((r) => Number(r.status) === 1 || Number(r.deleted) === 1);
  const supers = all.filter((r) => Number(r.is_super) === 1);

  console.log(`\n===== 旧库 dept=100（总部）员工分布 =====`);
  console.log(`原始总数=${rows.length}  测试/占位号=${test.length}（${test.map((r) => r.username).join(",")}）`);
  console.log(`真实员工=${all.length}  其中：在职=${active.length}  离职(停用/已删)=${left.length}  super_admin=${supers.length}`);
  console.log(`\n在职明细：`);
  for (const r of active) console.log(`  - ${r.nickname}(${r.username})  ${Number(r.is_super) === 1 ? "super_admin" : "总部管理员"}`);
  console.log(`\n离职明细：`);
  for (const r of left) console.log(`  - ${r.nickname}(${r.username})  status=${r.status} deleted=${r.deleted} login=${r.login_date ?? "—"}`);

  // dev 当前：这些 username 在新库存在情况
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) { console.log("\n（缺 DIRECT_URL，跳过 dev 比对）"); return; }
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    const usernames = all.map((r) => String(r.username));
    const existing = await prisma.user.findMany({
      where: { username: { in: usernames } },
      select: { username: true, deletedAt: true },
    });
    const existSet = new Map(existing.map((u) => [u.username, u.deletedAt]));
    const missingActive = active.filter((r) => !existSet.has(String(r.username)));
    console.log(`\n===== dev 当前比对 =====`);
    console.log(`总部真实员工 ${all.length} 人，dev 已存在(同名,含离职) ${existing.length} 人 → 在职漏迁 ${missingActive.length} 人`);
    for (const r of missingActive) console.log(`  ✗ 漏：${r.nickname}(${r.username})`);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌", e); process.exit(1); });
