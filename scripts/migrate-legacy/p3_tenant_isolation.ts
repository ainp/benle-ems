/**
 * p3_tenant_isolation.ts — 加盟多租户 RLS 跨租户隔离验证（P3）
 *
 * 目的：证明加盟校区（独立 organizationId）与总部 HQ 在 RLS 下【双向不可见】。
 * 这是新系统多租户隔离能力的端到端验证，也是「全覆盖加盟校区」的安全前提。
 *
 * 方法（全程单事务，最后强制回滚，零残留）：
 *   1. superuser 视角：查现有 HQ org（必须存在）+ 现有 HQ org 下学生基线数（>0）。
 *   2. superuser 建一条「加盟探针」：WHZN org（type=franchisee/franchisee_only，取自 campus-config）
 *      + 一条 organizationId=WHZN 的探针 Student（仅 name+orgId，RLS 按 orgId 过滤，campusId 可空）。
 *   3. SET LOCAL ROLE ems_app（切运行时角色，受 RLS 约束）+ enforce_rls=true，
 *      在【两个 org 上下文】各读一次（set_config('app.current_org_id') 事务内可反复切）：
 *        · ctx=WHZN：探针可见(=1) ✅ / HQ 学生不可见(=0) ✅  ← 加盟看不见总部
 *        · ctx=HQ  ：探针不可见(=0) ✅ / HQ 学生可见(=基线) ✅  ← 总部看不见加盟
 *   4. throw 回滚：探针 org/student 全部撤销，DB 零变更。
 *
 *   npx tsx scripts/migrate-legacy/p3_tenant_isolation.ts            # dev
 *   npx tsx scripts/migrate-legacy/p3_tenant_isolation.ts --dept=122 # 指定加盟校区配置
 *   npx tsx scripts/migrate-legacy/p3_tenant_isolation.ts --prod     # prod（先开隧道 + 设 PROD_DIRECT_URL）
 *
 * 注意：本脚本是【只验证】，永不写库（无 --apply 概念，事务恒回滚）。
 */
import { getPrisma, parseEtlOptions, banner } from "./lib/etl";
import { getCampusConfig, isDirect } from "./campus-config";

class Rollback extends Error {}

async function main() {
  // 复用 parseEtlOptions 拿 target/deptId（apply 被忽略——本脚本恒回滚）
  const opts = { ...parseEtlOptions("p3_tenant_isolation"), apply: false };
  const deptId = opts.deptId === 114 ? 122 : opts.deptId; // 默认拿一个加盟校区做探针
  const cfg = getCampusConfig(deptId);
  banner({ ...opts, deptId });

  if (isDirect(cfg)) {
    throw new Error(`dept=${deptId} 是直营（挂 HQ），无独立租户，无法验证跨租户隔离。请指定加盟校区（如 --dept=122）。`);
  }
  console.log(`\n验证对象：加盟 org=${cfg.orgCode}（${cfg.orgName}）vs 总部 HQ\n`);

  const prisma = getPrisma(opts);
  const checks: { label: string; actual: number; expected: number }[] = [];
  try {
    await prisma.$transaction(async (tx) => {
      // ---- 1. superuser：现有 HQ org + 基线 ----
      const hqOrg = await tx.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
      if (!hqOrg) throw new Error("未找到 HQ org（请先 01_org_campus --apply 建总部）");
      const hqBaseline = await tx.student.count({ where: { organizationId: hqOrg.id, deletedAt: null } });
      console.log(`HQ org=${hqOrg.id}  现有学生基线=${hqBaseline}`);
      if (hqBaseline === 0) {
        console.log(`⚠️  HQ 学生基线为 0（dev 可能未迁 03_students）——隔离断言仍有效，但"总部可见"侧将退化为 0=0。`);
      }

      // ---- 2. superuser：建加盟探针（WHZN org + 探针 student）----
      const whznOrg = await tx.organization.create({
        data: {
          // 探针用临时唯一 code/name（前缀 __P3_PROBE_）：第二轮「全量迁移后验隔离」场景真实加盟 org 已迁入，
          // 直接用 cfg.orgCode 会撞 unique(code)。p3 本就是建探针验 RLS 机制（回滚零残留），临时 code 等价且不冲突。
          code: `__P3_PROBE_${cfg.orgCode}__`, name: `__P3_PROBE_${cfg.orgName}__`, shortName: cfg.orgShortName,
          type: cfg.orgType, status: 1, dataOwnership: cfg.dataOwnership,
        },
        select: { id: true, type: true, dataOwnership: true },
      });
      console.log(`建加盟探针 org=${whznOrg.id}（type=${whznOrg.type} / dataOwnership=${whznOrg.dataOwnership}）`);
      if (whznOrg.type !== "franchisee" || whznOrg.dataOwnership !== "franchisee_only") {
        throw new Error(`加盟 org 配置错误：type=${whznOrg.type} dataOwnership=${whznOrg.dataOwnership}（应 franchisee/franchisee_only）`);
      }
      const probe = await tx.student.create({
        data: { name: "__P3_PROBE__", organizationId: whznOrg.id },
        select: { id: true },
      });
      console.log(`建加盟探针 student=${probe.id}\n`);

      // ---- 3. SET LOCAL ROLE ems_app + 双上下文读 ----
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
      await tx.$executeRawUnsafe(`SELECT set_config('app.enforce_rls','true',true)`);

      const countProbe = async () => {
        const r = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM students WHERE id=$1`, probe.id);
        return Number(r[0].n);
      };
      const countHq = async () => {
        const r = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM students WHERE "organizationId"=$1 AND "deletedAt" IS NULL`, hqOrg.id);
        return Number(r[0].n);
      };

      // ctx = WHZN（加盟）
      await tx.$executeRawUnsafe(`SELECT set_config('app.current_org_id',$1,true)`, whznOrg.id);
      checks.push({ label: "加盟ctx：探针可见", actual: await countProbe(), expected: 1 });
      checks.push({ label: "加盟ctx：HQ学生不可见（隔离）", actual: await countHq(), expected: 0 });

      // ctx = HQ（总部）
      await tx.$executeRawUnsafe(`SELECT set_config('app.current_org_id',$1,true)`, hqOrg.id);
      checks.push({ label: "总部ctx：加盟探针不可见（隔离）", actual: await countProbe(), expected: 0 });
      checks.push({ label: "总部ctx：HQ学生可见", actual: await countHq(), expected: hqBaseline });

      throw new Rollback(); // 撤销探针，DB 零变更
    }, { timeout: 60_000 }).catch((e) => { if (!(e instanceof Rollback)) throw e; });

    // ---- 4. 判定 ----
    console.log("跨租户隔离断言：");
    let allOk = true;
    for (const c of checks) {
      const ok = c.actual === c.expected;
      allOk = allOk && ok;
      console.log(`   ${ok ? "✅" : "❌"} ${c.label.padEnd(28)} 实际 ${c.actual} / 期望 ${c.expected}`);
    }
    console.log(`\n${allOk ? "✅ 多租户 RLS 跨租户隔离验证通过（双向不可见，探针已回滚）" : "❌ 隔离验证失败！加盟数据可能串到总部，禁止迁加盟校区"}`);
    if (!allOk) process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error("❌ 验证失败:", e.message); process.exit(1); });
