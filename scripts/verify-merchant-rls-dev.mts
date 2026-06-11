/**
 * dev 验证：merchant_accounts 纳入 M2.6 deny-by-default RLS（plan_payment_multi_merchant.md §10 步骤2）
 *
 * 手法：本地 tsx 直接 import 真实 rls-shadow-audit + prisma 上下文，连 dev DB，
 *       自建两 org fixture（OrgA/OrgB 各 1 campus + 1 收款账户）→ 用真实 RLS 上下文 probe 隔离 →
 *       硬删清理（可重复跑、不留垃圾、不碰 prod）。
 *
 * 覆盖：
 *   ① rls-shadow-audit 四项全绿（含新表 merchant_accounts：policy 13/13 + ENABLE/FORCE + null-org + deny）
 *   ② org A 上下文只见 A 的账户（不见 B）—— 加盟商隔离正向
 *   ③ org B 上下文只见 B 的账户（不见 A）—— 反向
 *   ④ 无上下文裸查 = 0 行 deny
 *   ⑤ bypass 见全部
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-merchant-rls-dev.mts
 */
import { readFileSync } from "node:fs";

// 注入 dev env —— 必须在 import 任何业务模块之前（@/lib/env 在 import 时强校验）
for (const line of readFileSync(".env.development.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.CHROMIUM_TOKEN ||= "verify-dummy-token-0123456789";

const fails: string[] = [];
const ok = (m: string) => console.log(`  ✅ ${m}`);
const bad = (m: string) => { console.log(`  ❌ ${m}`); fails.push(m); };
const assert = (c: boolean, m: string) => (c ? ok(m) : bad(m));

const TAG = `__T_MERCHRLS_${Date.now()}`;

async function main() {
  const { collectRlsShadowFailures } = await import("@/lib/jobs/definitions/rls-shadow-audit");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  const { prisma, prismaTxBase } = await import("@/lib/prisma");

  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const bypassTx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));

  /** 用真实 RLS 上下文（prismaTxBase 无 hook，手动 SET LOCAL ROLE + set_config）统计本次 TAG 的账户数 */
  const probeCount = (opts: { orgId?: string; bypass?: boolean }) =>
    prismaTxBase.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ems_app`);
      if (opts.bypass) await tx.$executeRawUnsafe(`SELECT set_config('app.bypass_rls','true',true)`);
      else if (opts.orgId) await tx.$executeRawUnsafe(`SELECT set_config('app.current_org_id',$1,true)`, opts.orgId);
      // 仅统计本次 TAG 的账户，避免 dev 已有数据干扰；deny policy 不读 enforce_rls，只看 org/bypass
      const r = await tx.$queryRawUnsafe<Array<{ cnt: number }>>(
        `SELECT count(*)::int AS cnt FROM merchant_accounts WHERE name LIKE '${TAG}%'`,
      );
      return r[0]?.cnt ?? -1;
    });

  try {
    console.log(`\n=== ① rls-shadow-audit 四项全绿（含 merchant_accounts）===`);
    const failures = await collectRlsShadowFailures();
    assert(
      failures.length === 0,
      `四项巡检全绿：${failures.length ? failures.map((f) => `${f.check}:${f.detail}`).join(" | ") : "无异常"}`,
    );

    console.log(`\n=== 自建两 org fixture（OrgA/OrgB 各 1 campus + 1 收款账户）===`);
    const fx = await bypassTx(async (t) => {
      const orgA = await t.organization.create({ data: { code: `${TAG}_OA`, name: "RLS测试OrgA", type: "franchisee" }, select: { id: true } });
      const orgB = await t.organization.create({ data: { code: `${TAG}_OB`, name: "RLS测试OrgB", type: "franchisee" }, select: { id: true } });
      const campusA = await t.campus.create({ data: { name: `${TAG}_CA`, organizationId: orgA.id }, select: { id: true } });
      const campusB = await t.campus.create({ data: { name: `${TAG}_CB`, organizationId: orgB.id }, select: { id: true } });
      await t.merchantAccount.create({ data: { campusId: campusA.id, organizationId: orgA.id, channel: "wechat", name: `${TAG}_AA` } });
      await t.merchantAccount.create({ data: { campusId: campusB.id, organizationId: orgB.id, channel: "wechat", name: `${TAG}_AB` } });
      return { orgA, orgB };
    });
    ok("fixture 建立成功（2 org / 2 campus / 2 account，均在 bypass 上下文写入）");

    console.log(`\n=== ②③④⑤ 真实 RLS 上下文隔离 probe ===`);
    const scopedA = await probeCount({ orgId: fx.orgA.id });
    assert(scopedA === 1, `org A 上下文只见自己的账户（实得 ${scopedA}，期望 1；看不到 B）`);
    const scopedB = await probeCount({ orgId: fx.orgB.id });
    assert(scopedB === 1, `org B 上下文只见自己的账户（实得 ${scopedB}，期望 1；看不到 A）`);
    const naked = await probeCount({});
    assert(naked === 0, `无 org 上下文裸查 = 0 行 deny（实得 ${naked}，期望 0）`);
    const bypassAll = await probeCount({ bypass: true });
    assert(bypassAll === 2, `bypass 见全部账户（实得 ${bypassAll}，期望 2）`);

    console.log(`\n=== ⑥ 运行时 no-context 告警白名单含 MerchantAccount（Codex 复审修复点）===`);
    const { reportNoContextQuery, __clearNoCtxThrottleForTest } = await import("@/lib/prisma-rls-context");
    __clearNoCtxThrottleForTest();
    const warned = reportNoContextQuery("MerchantAccount", "findMany");
    assert(warned === true, `无上下文裸访问 MerchantAccount 触发 [rls-shadow][no-context] 告警（实得 ${warned}，期望 true）`);
    const notWarned = reportNoContextQuery("Campus", "findMany");
    assert(notWarned === false, `非 RLS 表 Campus 不告警（实得 ${notWarned}，期望 false，对照）`);
  } finally {
    await bypassTx(async (t) => {
      await t.merchantAccount.deleteMany({ where: { name: { startsWith: TAG } } });
      await t.campus.deleteMany({ where: { name: { startsWith: TAG } } });
      await t.organization.deleteMany({ where: { code: { startsWith: TAG } } });
    });
    await prisma.$disconnect();
    await prismaTxBase.$disconnect();
  }

  console.log(`\n${"=".repeat(48)}`);
  if (fails.length) {
    console.log(`❌ 失败 ${fails.length} 项：`);
    fails.forEach((f) => console.log(`   - ${f}`));
    process.exit(1);
  }
  console.log(`🎉 全部通过（merchant_accounts RLS 隔离 + 纳入巡检，真实上下文端到端）`);
}

main().catch((e) => { console.error("脚本异常:", e?.stack || e?.message || e); process.exit(1); });
