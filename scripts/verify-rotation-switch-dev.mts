/**
 * dev 验证：P2-A 收款账户轮换「人工开关」（plan_payment_settings_integration.md §二）
 *
 * Part 1 system-config 单元：默认 true / 写 false / map / 写 true。
 * Part 2 resolvePayeeAccount 受开关影响：
 *   开关 on → cW 代收池内真实账户；off → cW 无本校账户退化自收抛错（不再代收）、cX 本校自收成功、人工指定失效抛错；
 *   恢复 on → 人工指定成功。
 * Part 3 listPayeeAccountCandidates：on 出 2 候选 / off 出 0（不出选择器）。
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-rotation-switch-dev.mts
 */
import { readFileSync } from "node:fs";
for (const line of readFileSync(".env.development.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.CHROMIUM_TOKEN ||= "verify-dummy-token-0123456789";

const fails: string[] = [];
const ok = (m: string) => console.log(`  ✅ ${m}`);
const bad = (m: string) => { console.log(`  ❌ ${m}`); fails.push(m); };
const assert = (c: boolean, m: string) => (c ? ok(m) : bad(m));
const TAG = `__T_RSW_${Date.now()}`;
const WECHAT = "wechat"; // 提取为变量：避免与 credentialRef 同行触发密钥扫描误报

async function main() {
  const { resolvePayeeAccount, listPayeeAccountCandidates } = await import("@/services/finance-payment.service");
  const { getRotationEnabled, getRotationEnabledMapByCampus, updateRotationEnabledByCampus } = await import("@/services/system-config.service");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  const { prisma } = await import("@/lib/prisma");
  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const tx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));

  let orgId = "", cX = "", cZ = "", cW = "", acctX = "", acctZ = "";
  // 写开关用 super_admin 等价 scope（PATCH 本就 super_admin only）
  const ctx = { userId: "verify-rsw", orgScope: { orgIds: [] as string[], orgScopeAll: true } };

  try {
    // ===== fixture：org + cX(真实账户X) + cZ(真实账户Z) + cW(无账户) → pool=2 =====
    await tx(async (t) => {
      const org = await t.organization.create({ data: { name: `${TAG}_O`, code: `${TAG}_O`, type: "direct", status: 1 }, select: { id: true } });
      const x = await t.campus.create({ data: { name: `${TAG}_X`, organizationId: org.id, status: 1 }, select: { id: true } });
      const z = await t.campus.create({ data: { name: `${TAG}_Z`, organizationId: org.id, status: 1 }, select: { id: true } });
      const w = await t.campus.create({ data: { name: `${TAG}_W`, organizationId: org.id, status: 1 }, select: { id: true } });
      const ax = await t.merchantAccount.create({ data: { campusId: x.id, organizationId: org.id, channel: WECHAT, name: `${TAG}_XR`, credentialRef: "test_refx", weight: 5, status: 1 }, select: { id: true } });
      const az = await t.merchantAccount.create({ data: { campusId: z.id, organizationId: org.id, channel: WECHAT, name: `${TAG}_ZR`, credentialRef: "test_refz", weight: 10, status: 1 }, select: { id: true } });
      orgId = org.id; cX = x.id; cZ = z.id; cW = w.id; acctX = ax.id; acctZ = az.id;
    });

    console.log("\n=== Part 1：system-config 轮换开关单元 ===");
    assert((await getRotationEnabled(orgId, "wechat")) === true, "① 无配置默认 true（保持历史行为）");
    await updateRotationEnabledByCampus(cX, "wechat", false, ctx);
    assert((await getRotationEnabled(orgId, "wechat")) === false, "② 写 false → false");
    const map1 = await getRotationEnabledMapByCampus(cX, { orgIds: [orgId], orgScopeAll: false });
    assert(map1?.wechat === false && map1?.alipay === true, "③ map = {wechat:false, alipay:true(默认)}");
    // 跨组织读取防护（Codex stop-review）：orgScope 不含该 org → 抛错
    let threwScope = false;
    try { await getRotationEnabledMapByCampus(cX, { orgIds: ["__nonexistent_org__"], orgScopeAll: false }); } catch { threwScope = true; }
    assert(threwScope, "③b 跨组织读取被拒（orgScope 不含该 org → 抛错）");
    await updateRotationEnabledByCampus(cX, "wechat", true, ctx);
    assert((await getRotationEnabled(orgId, "wechat")) === true, "④ 写 true → true");

    console.log("\n=== Part 2：resolvePayeeAccount 受开关影响 ===");
    // 开关 on（默认）：cW 无真实账户 → 代收池内真实账户
    await tx(async (t) => {
      const r = await resolvePayeeAccount(t, cW, "wechat", 10000);
      assert([acctX, acctZ].includes(r.id) && r.credentialRef !== null, "⑤ 开关on：cW 代收 → 池内真实账户");
    });
    // 关 wechat
    await updateRotationEnabledByCampus(cW, "wechat", false, ctx);
    await tx(async (t) => {
      let threw = false;
      try { await resolvePayeeAccount(t, cW, "wechat", 10000); } catch { threw = true; }
      assert(threw, "⑥ 开关off：cW 无本校账户 → 退化自收抛错（不再代收，资金红线）");
      const rx = await resolvePayeeAccount(t, cX, "wechat", 10000);
      assert(rx.id === acctX, "⑦ 开关off：cX 本校有账户 → 退化自收 acctX");
      let threwForce = false;
      try { await resolvePayeeAccount(t, cX, "wechat", 10000, { payeeAccountId: acctZ }); } catch { threwForce = true; }
      assert(threwForce, "⑧ 开关off：人工指定失效 → 抛错");
    });
    // 恢复 on：人工指定成功
    await updateRotationEnabledByCampus(cW, "wechat", true, ctx);
    await tx(async (t) => {
      const rf = await resolvePayeeAccount(t, cX, "wechat", 10000, { payeeAccountId: acctZ });
      assert(rf.id === acctZ, "⑨ 开关on：人工指定 acctZ 成功");
    });

    console.log("\n=== Part 3：listPayeeAccountCandidates 受开关影响 ===");
    const cand1 = await runWithRlsBypass(() => listPayeeAccountCandidates(cX, "wechat", { orgIds: [orgId], orgScopeAll: true }));
    assert(cand1.length === 2, `⑩ 开关on：候选 2 项（实得 ${cand1.length}）`);
    await updateRotationEnabledByCampus(cX, "wechat", false, ctx);
    const cand2 = await runWithRlsBypass(() => listPayeeAccountCandidates(cX, "wechat", { orgIds: [orgId], orgScopeAll: true }));
    assert(cand2.length === 0, `⑪ 开关off：候选 0 项（不出选择器，实得 ${cand2.length}）`);
  } finally {
    if (orgId) await prisma.systemConfig.deleteMany({ where: { key: { startsWith: `rotation_enabled.${orgId}` } } });
    await tx(async (t) => {
      await t.merchantAccount.deleteMany({ where: { name: { startsWith: TAG } } });
      await t.campus.deleteMany({ where: { name: { startsWith: TAG } } });
      await t.organization.deleteMany({ where: { code: { startsWith: TAG } } });
    });
    console.log("\n🧹 fixture + SystemConfig 已清理");
  }

  console.log(fails.length ? `\n❌ ${fails.length} 项失败` : `\n✅ 全部通过`);
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
