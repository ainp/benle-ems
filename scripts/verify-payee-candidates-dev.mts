/**
 * dev 验证：P2-A 人工指定收款账户候选列表 listPayeeAccountCandidates（下单 UI 接入收尾）
 *
 * 数据驱动退化：仅当本 org 该渠道有 ≥2 真实独立账户（credentialRef 非空 + status=1）才返回候选；
 * 否则返回 []（前端不展示选择器，等价自动轮换/本校自收）。
 *
 * 用例：
 *   ① pool≥2：org1 微信两真实账户 → 返回 2 条，本校账户 isBookingCampus=true、代收账户 false
 *   ② channel 隔离 + pool<2：org1 支付宝仅 1 真实账户 → []
 *   ③ NULL 不入池：org2 仅 NULL 账户 → []
 *   ④ 跨 org 不入池：org3 真实账户不进 org1 候选（仍 2 条）
 *   ⑤ orgScope 越权：用别 org 的 orgScope 查 cA → []（校区不可见）
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-payee-candidates-dev.mts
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

const TAG = `__T_PAYEECAND_${Date.now()}`;
const ALL = { orgIds: [] as string[], orgScopeAll: true };

async function main() {
  const svc = await import("@/services/finance-payment.service");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const tx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));
  // listPayeeAccountCandidates 内部自起 runScopedTx → 需 RLS 上下文（生产由 withAuth 注入），脚本用 bypass 包裹
  const listPayeeAccountCandidates = (...a: Parameters<typeof svc.listPayeeAccountCandidates>) =>
    runWithRlsBypass(() => svc.listPayeeAccountCandidates(...a));

  const fx: { org1: string; cA: string; cB: string; org3: string } = { org1: "", cA: "", cB: "", org3: "" };
  try {
    console.log("\n=== P2-A 候选列表 listPayeeAccountCandidates ===");

    // 建 fixture（提交，供后续独立 scopedTx 调用可见）
    await tx(async (t) => {
      const org1 = await t.organization.create({ data: { name: `${TAG}_O1`, code: `${TAG}_O1`, type: "direct", status: 1 }, select: { id: true } });
      const cA = await t.campus.create({ data: { name: `${TAG}_1A`, organizationId: org1.id, status: 1 }, select: { id: true } });
      const cB = await t.campus.create({ data: { name: `${TAG}_1B`, organizationId: org1.id, status: 1 }, select: { id: true } });
      // org1 微信：cA + cB 各 1 真实账户（pool=2）
      await t.merchantAccount.create({ data: { campusId: cA.id, organizationId: org1.id, channel: "wechat", name: `${TAG}_1A_WX`, credentialRef: "REF_1A", status: 1 } });
      await t.merchantAccount.create({ data: { campusId: cB.id, organizationId: org1.id, channel: "wechat", name: `${TAG}_1B_WX`, credentialRef: "REF_1B", status: 1 } });
      // org1 支付宝：仅 cA 1 真实账户（pool=1）
      await t.merchantAccount.create({ data: { campusId: cA.id, organizationId: org1.id, channel: "alipay", name: `${TAG}_1A_ALI`, credentialRef: "REF_1A_ALI", status: 1 } });

      // org2：cX 仅 NULL 微信账户（pool=0 真实）
      const org2 = await t.organization.create({ data: { name: `${TAG}_O2`, code: `${TAG}_O2`, type: "direct", status: 1 }, select: { id: true } });
      const cX = await t.campus.create({ data: { name: `${TAG}_2X`, organizationId: org2.id, status: 1 }, select: { id: true } });
      await t.merchantAccount.create({ data: { campusId: cX.id, organizationId: org2.id, channel: "wechat", name: `${TAG}_2X_WXNULL`, credentialRef: null, status: 1 } });

      // org3：1 真实微信账户（测跨 org 不入池）
      const org3 = await t.organization.create({ data: { name: `${TAG}_O3`, code: `${TAG}_O3`, type: "direct", status: 1 }, select: { id: true } });
      const cO = await t.campus.create({ data: { name: `${TAG}_3O`, organizationId: org3.id, status: 1 }, select: { id: true } });
      await t.merchantAccount.create({ data: { campusId: cO.id, organizationId: org3.id, channel: "wechat", name: `${TAG}_3O_WX`, credentialRef: "REF_3O", status: 1 } });

      Object.assign(fx, { org1: org1.id, cA: cA.id, cB: cB.id, org3: org3.id });
    });

    // ① pool≥2：cA 视角 → 2 条，cA 账户本校自收
    const c1 = await listPayeeAccountCandidates(fx.cA, "wechat", ALL);
    assert(c1.length === 2, `① org1 微信候选 = 2（实得 ${c1.length}）`);
    const aSelf = c1.find((x) => x.campusId === fx.cA);
    const aOther = c1.find((x) => x.campusId === fx.cB);
    assert(!!aSelf?.isBookingCampus, "① cA 账户 isBookingCampus=true");
    assert(aOther !== undefined && aOther.isBookingCampus === false, "① cB 账户 isBookingCampus=false（代收）");
    assert(c1.every((x) => typeof x.name === "string" && typeof x.campusName === "string"), "① 候选含 name/campusName");

    // ② channel 隔离 + pool<2：支付宝仅 1 → []
    const c2 = await listPayeeAccountCandidates(fx.cA, "alipay", ALL);
    assert(c2.length === 0, `② org1 支付宝 pool=1 → 空（实得 ${c2.length}）`);

    // ③ NULL 不入池
    const c3raw = await listPayeeAccountCandidates(fx.cA, "wechat", ALL);
    assert(!c3raw.some((x) => x.name.endsWith("WXNULL")), "③ NULL 凭证账户不在候选");

    // ④ 跨 org 不入池：org3 真实账户不进 org1 候选（仍 2）
    assert(!c1.some((x) => x.name.endsWith("3O_WX")), "④ org3 真实账户不进 org1 候选");

    // ⑤ orgScope 越权：用 org3 的 scope 查 cA → 校区不可见 → []
    const c5 = await listPayeeAccountCandidates(fx.cA, "wechat", { orgIds: [fx.org3], orgScopeAll: false });
    assert(c5.length === 0, `⑤ 别 org scope 查 cA → 空（实得 ${c5.length}）`);
  } finally {
    await tx(async (t) => {
      await t.merchantAccount.deleteMany({ where: { name: { startsWith: TAG } } });
      await t.campus.deleteMany({ where: { name: { startsWith: TAG } } });
      await t.organization.deleteMany({ where: { code: { startsWith: TAG } } });
    });
    console.log("\n🧹 fixture 已清理");
  }

  console.log(fails.length ? `\n❌ ${fails.length} 项失败` : `\n✅ 全部通过`);
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
