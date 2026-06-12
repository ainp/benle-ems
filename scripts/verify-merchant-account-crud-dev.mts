/**
 * dev 验证：收款账户 CRUD service（plan_payment_multi_merchant.md §10 步骤7 后端）
 *
 * 覆盖：create 派生 organizationId + 越权拒绝（配别 org 校区）+ 禁删守卫（有支付记录）+ 正常删。
 * 跑法：node_modules/.bin/tsx scripts/verify-merchant-account-crud-dev.mts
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

const TAG = `__T_MACRUD_${Date.now()}`;

async function main() {
  const { queryMerchantAccounts, createMerchantAccount, updateMerchantAccount, deleteMerchantAccount } = await import("@/services/merchant-account.service");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  const { prisma } = await import("@/lib/prisma");

  const bypass = <T>(fn: () => Promise<T>) => runWithRlsBypass(fn);
  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const tx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));

  try {
    const fx = await tx(async (t) => {
      const orgA = await t.organization.create({ data: { name: `${TAG}_OA`, code: `${TAG}_OA`, type: "franchisee", status: 1 }, select: { id: true } });
      const orgB = await t.organization.create({ data: { name: `${TAG}_OB`, code: `${TAG}_OB`, type: "franchisee", status: 1 }, select: { id: true } });
      const campusA = await t.campus.create({ data: { name: `${TAG}_CA`, organizationId: orgA.id, status: 1 }, select: { id: true } });
      const campusB = await t.campus.create({ data: { name: `${TAG}_CB`, organizationId: orgB.id, status: 1 }, select: { id: true } });
      return { orgA, orgB, campusA, campusB };
    });
    const scopeA = { orgIds: [fx.orgA.id], orgScopeAll: false };

    console.log(`\n=== ① create：派生 organizationId = 校区 org ===`);
    const acctA = await bypass(() => createMerchantAccount({ campusId: fx.campusA.id, channel: "wechat", name: `${TAG}_AcctA`, credentialRef: "ZHUHAI", status: 1 }, scopeA));
    assert(acctA.organizationId === fx.orgA.id, `organizationId 派生自校区 org（实得 ${acctA.organizationId === fx.orgA.id ? "✓" : acctA.organizationId}）`);
    assert(acctA.credentialRef === "ZHUHAI", `credentialRef 落库`);

    console.log(`\n=== ② query 含新建 ===`);
    const list = await bypass(() => queryMerchantAccounts({ orgIds: [], orgScopeAll: true }));
    assert(list.some((a) => a.id === acctA.id), `查询返回新建账户`);

    console.log(`\n=== ③ update：改状态 + credentialRef ===`);
    const upd = await bypass(() => updateMerchantAccount(acctA.id, { status: 0, credentialRef: "ZHUHAI_V2" }));
    assert(upd.status === 0 && upd.credentialRef === "ZHUHAI_V2", `更新生效（status=${upd.status} ref=${upd.credentialRef}）`);

    console.log(`\n=== ④ 越权：用 orgA scope 配 orgB 校区 → 拒绝 ===`);
    let permErr = "";
    try { await bypass(() => createMerchantAccount({ campusId: fx.campusB.id, channel: "wechat", name: `${TAG}_X`, status: 1 }, scopeA)); } catch (e) { permErr = e instanceof Error ? e.message : String(e); }
    assert(permErr.includes("无权"), `跨 org 配账户被拒：「${permErr}」`);

    console.log(`\n=== ⑤ 禁删守卫：有支付记录引用 → 拒绝 ===`);
    await tx((t) => t.payment.create({ data: { no: `${TAG}_PAY`, price: 10, status: 0, organizationId: fx.orgA.id, payeeAccountId: acctA.id } }));
    let delErr = "";
    try { await bypass(() => deleteMerchantAccount(acctA.id)); } catch (e) { delErr = e instanceof Error ? e.message : String(e); }
    assert(delErr.includes("不可删除"), `有支付记录禁删：「${delErr}」`);

    console.log(`\n=== ⑥ 正常删：无支付记录账户 → 成功 ===`);
    const acctC = await bypass(() => createMerchantAccount({ campusId: fx.campusA.id, channel: "alipay", name: `${TAG}_AcctC`, credentialRef: "ZHUHAI", status: 1 }, scopeA));
    const delRes = await bypass(() => deleteMerchantAccount(acctC.id));
    assert(delRes.success === true, `无引用账户删除成功`);
    const after = await bypass(() => queryMerchantAccounts({ orgIds: [], orgScopeAll: true }));
    assert(!after.some((a) => a.id === acctC.id), `删除后查询不再返回`);
  } finally {
    await tx(async (t) => {
      await t.payment.deleteMany({ where: { no: { startsWith: TAG } } });
      await t.merchantAccount.deleteMany({ where: { name: { startsWith: TAG } } });
      await t.campus.deleteMany({ where: { name: { startsWith: TAG } } });
      await t.organization.deleteMany({ where: { code: { startsWith: TAG } } });
    });
    await prisma.$disconnect();
  }

  console.log(`\n${"=".repeat(48)}`);
  if (fails.length) {
    console.log(`❌ 失败 ${fails.length} 项：`);
    fails.forEach((f) => console.log(`   - ${f}`));
    process.exit(1);
  }
  console.log(`🎉 全部通过（收款账户 CRUD + 派生 org + 越权拒绝 + 禁删守卫）`);
}

main().catch((e) => { console.error("脚本异常:", e?.stack || e?.message || e); process.exit(1); });
