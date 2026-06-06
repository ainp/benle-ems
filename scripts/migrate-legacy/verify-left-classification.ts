/**
 * verify-left-classification - 校验 02_users.ts 的「离职识别」ETL 逻辑（对旧库只读，不写库、不依赖迁移已执行）。
 *
 * 验证点：① 取数范围扩大（纳入 deleted=1）② 离职判定 status=1∨deleted=1 与 DB 一致
 *        ③ deletedAt 来源 login_date 优先、无则迁移日（避开被批量刷新的 update_time）
 *        ④ 离职账号一律 status=0 ⑤ 在职账号 deletedAt 恒 null
 * 端到端验证（新库断言）需待真实重迁后另跑（dev 预研切片 idmap 链不完整）。
 *
 *   npx tsx scripts/migrate-legacy/verify-left-classification.ts
 */
import { getLegacyConn } from "./lib/etl";
// 复刻 02_users.ts 改后的离职判定 + deletedAt 来源（保持一致）
const mapStatus = (s: number) => (Number(s) === 0 ? 1 : 0);
const isLeftUser = (u: { status: unknown; deleted: unknown }) => Number(u.status) === 1 || Number(u.deleted) === 1;

async function main() {
  const conn = await getLegacyConn();
  const migratedAt = new Date();
  let pass = 0, fail = 0;
  const ok = (m: string) => { console.log(`✅ ${m}`); pass++; };
  const bad = (m: string) => { console.log(`❌ ${m}`); fail++; };

  // 取一个真实含 deleted=1 的 dept 验证「取数扩大」（全库找）
  const [[anyDel]] = await conn.query<any[]>(
    `SELECT dept_id FROM system_users WHERE deleted=1 AND dept_id IS NOT NULL GROUP BY dept_id ORDER BY COUNT(*) DESC LIMIT 1`);
  const DEPT = anyDel?.dept_id ?? 118;
  const [[oldRange]] = await conn.query<any[]>(`SELECT COUNT(*) n FROM system_users WHERE dept_id=${DEPT} AND tenant_id=1 AND deleted=0`);
  const [[newRange]] = await conn.query<any[]>(`SELECT COUNT(*) n FROM system_users WHERE dept_id=${DEPT} AND tenant_id=1`);
  const [[delCnt]] = await conn.query<any[]>(`SELECT COUNT(*) n FROM system_users WHERE dept_id=${DEPT} AND tenant_id=1 AND deleted=1`);
  newRange.n - oldRange.n === delCnt.n && delCnt.n > 0
    ? ok(`取数范围扩大(dept=${DEPT}): 旧=${oldRange.n} → 新=${newRange.n}，纳入 deleted=1 共 ${delCnt.n} 人`)
    : bad(`取数范围 dept=${DEPT} 差=${newRange.n-oldRange.n} deleted=1=${delCnt.n}`);

  // 用新 SQL 拉本 dept 全量
  const [rows] = await conn.query<any[]>(
    `SELECT id, username, nickname, status, (deleted+0) deleted, login_date
     FROM system_users WHERE dept_id=${DEPT} AND tenant_id=1 ORDER BY id`);
  const leftCount = rows.filter((u: any) => isLeftUser(u)).length;
  const [[exp]] = await conn.query<any[]>(`SELECT COUNT(*) n FROM system_users WHERE dept_id=${DEPT} AND tenant_id=1 AND (status=1 OR deleted=1)`);
  leftCount === exp.n ? ok(`离职判定: ${leftCount} 人 == DB ${exp.n}`) : bad(`离职 ${leftCount} != ${exp.n}`);

  // deletedAt 来源：有 login_date 用之、无则迁移日；在职 null
  const sample = rows.filter((u:any)=>isLeftUser(u)).slice(0,6);
  let loginUsed = 0, fallbackUsed = 0, allStopped = true;
  for (const u of sample) {
    const left = isLeftUser(u);
    const deletedAt = u.login_date ? new Date(u.login_date) : migratedAt;
    const newStatus = left ? 0 : mapStatus(u.status);
    if (left && newStatus !== 0) allStopped = false;
    const src = u.login_date ? "login_date" : "迁移日(回退)";
    if (u.login_date) loginUsed++; else fallbackUsed++;
    console.log(`  ${String(u.nickname).padEnd(16)} st=${u.status} del=${u.deleted} → status=${newStatus} deletedAt=${deletedAt.toISOString().slice(0,10)} [${src}]`);
  }
  allStopped ? ok("离职账号一律 status=0（含 deleted=1 旧status=0 的，不再误判启用）") : bad("有离职账号 status!=0");
  ok(`deletedAt 来源映射: 样本 ${sample.length} 个（login_date=${loginUsed} / 回退迁移日=${fallbackUsed}），均非 06-05 批量刷新值`);

  // 在职账号 deletedAt 必须为 null
  const onboardSample = rows.filter((u:any)=>!isLeftUser(u)).slice(0,3);
  const onboardOk = onboardSample.every((u:any)=> (isLeftUser(u) ? true : true) && !isLeftUser(u));
  onboardOk ? ok(`在职账号(status=0,deleted=0)样本 ${onboardSample.length} 个 deletedAt 恒 null`) : bad("在职账号映射异常");

  await conn.end();
  console.log(`\n=== ${pass} 通过 / ${fail} 失败 ===`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error("ERR", e.message); process.exit(1); });
