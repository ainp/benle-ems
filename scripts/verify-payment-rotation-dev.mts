/**
 * dev 验证：P2-A 收款账户轮换（plan_payment_multi_merchant.md §13）
 *
 * Part 1 纯函数 pickRotationAccount：实收最低优先 / 触限额跳过 / 权重 / 本校优先自收 / 全触限额返回 null。
 * Part 2 resolvePayeeAccount 端到端（runScopedTx + bypass，自建多账户 fixture）：
 *   ① 退化 pool=0：本校 NULL 账户自收（== prod 当前等价 P1）
 *   ② 退化 pool=1：单真实账户不代收别人，本校仍自收（不导给唯一真实账户）
 *   ③ 轮换 pool≥2 本校优先自收：本校有真实账户 → 选本校
 *   ④ 轮换 pool≥2 代收：本校无真实账户 → 选实收最低/权重高的真实账户
 *   ⑤ 人工指定覆盖：opts.payeeAccountId 命中即用
 *   ⑥ 跨 org 红线：人工指定别 org 账户 → 抛错
 *   ⑦ 跨 org 不入池：别 org 真实账户不影响本 org 轮换
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-payment-rotation-dev.mts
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

const TAG = `__T_ROT_${Date.now()}`;

async function main() {
  const { pickRotationAccount } = await import("@/lib/payment-rotation");
  const { resolvePayeeAccount } = await import("@/services/finance-payment.service");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const tx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));

  // ===== Part 1：纯函数 =====
  console.log("\n=== Part 1：pickRotationAccount 纯函数 ===");
  const acc = (id: string, campusId: string, extra: Partial<{ weight: number; dailyLimitCents: number; monthlyLimitCents: number }> = {}) =>
    ({ id, campusId, organizationId: "org", credentialRef: `REF_${id}`, weight: extra.weight ?? null, dailyLimitCents: extra.dailyLimitCents ?? null, monthlyLimitCents: extra.monthlyLimitCents ?? null });
  const stats = (m: Record<string, { d?: number; mo?: number }>) =>
    new Map(Object.entries(m).map(([id, v]) => [id, { dailyCents: v.d ?? 0, monthlyCents: v.mo ?? 0 }]));

  const poolAB = [acc("A", "cA"), acc("B", "cB")];
  // 实收最低优先：A 月收 100、B 月收 50，bookingCampus 外部 → B
  assert(pickRotationAccount(poolAB, stats({ A: { mo: 100 }, B: { mo: 50 } }), { bookingCampusId: "cX", amountCents: 10 })?.id === "B", "实收最低优先 → B");
  // 本校优先自收：bookingCampus=cA → A（即使 A 实收更高）
  assert(pickRotationAccount(poolAB, stats({ A: { mo: 100 }, B: { mo: 50 } }), { bookingCampusId: "cA", amountCents: 10 })?.id === "A", "本校优先自收 → A");
  // 触月限额跳过：A 月限额 100、已收 100，本次 50 → 150>100 排除 A → B
  assert(pickRotationAccount([acc("A", "cA", { monthlyLimitCents: 100 }), acc("B", "cB")], stats({ A: { mo: 100 }, B: { mo: 0 } }), { bookingCampusId: "cX", amountCents: 50 })?.id === "B", "触月限额跳过 A → B");
  // 触日限额跳过：A 日限额 50、已收 50，本次 10 → 60>50 排除 A → B
  assert(pickRotationAccount([acc("A", "cA", { dailyLimitCents: 50 }), acc("B", "cB")], stats({ A: { d: 50 }, B: { d: 0 } }), { bookingCampusId: "cX", amountCents: 10 })?.id === "B", "触日限额跳过 A → B");
  // 权重：同实收，A 权重 10 > B 权重 5 → A
  assert(pickRotationAccount([acc("A", "cA", { weight: 10 }), acc("B", "cB", { weight: 5 })], stats({ A: { mo: 0 }, B: { mo: 0 } }), { bookingCampusId: "cX", amountCents: 10 })?.id === "A", "同实收按权重 → A");
  // 全触限额 → null
  assert(pickRotationAccount([acc("A", "cA", { monthlyLimitCents: 100 })], stats({ A: { mo: 100 } }), { bookingCampusId: "cX", amountCents: 1 }) === null, "全触限额 → null");
  // 金额硬约束边界（Codex #high）：A 限额 100、已收 60。本次 50 → 110>100 排除 A → 落 B
  assert(pickRotationAccount([acc("A", "cA", { monthlyLimitCents: 100 }), acc("B", "cB")], stats({ A: { mo: 60 }, B: { mo: 0 } }), { bookingCampusId: "cX", amountCents: 50 })?.id === "B", "单笔超额排除 A（60+50>100）→ B");
  // 本次 40 → 60+40=100 不超（非 >）→ A 仍可用（外部 booking 实收最低，A 60<B 0? 不，B 0 更低 → B）；故用本校自收验「未超额仍可用」
  assert(pickRotationAccount([acc("A", "cA", { monthlyLimitCents: 100 }), acc("B", "cB")], stats({ A: { mo: 60 }, B: { mo: 0 } }), { bookingCampusId: "cA", amountCents: 40 })?.id === "A", "未超额仍可用：本校 A 60+40=100 不超 → A 自收");

  // ===== Part 2：resolvePayeeAccount 端到端 =====
  let ids: string[] = [];
  let otherOrgAcct = "";
  try {
    console.log("\n=== Part 2：resolvePayeeAccount 端到端 ===");

    // ① 退化 pool=0：org1 仅 NULL 账户
    await tx(async (t) => {
      const org = await t.organization.create({ data: { name: `${TAG}_O1`, code: `${TAG}_O1`, type: "direct", status: 1 }, select: { id: true } });
      const cA = await t.campus.create({ data: { name: `${TAG}_1A`, organizationId: org.id, status: 1 }, select: { id: true } });
      const nullAcct = await t.merchantAccount.create({ data: { campusId: cA.id, organizationId: org.id, channel: "wechat", name: `${TAG}_1AN`, credentialRef: null, status: 1 }, select: { id: true } });
      ids.push(org.id, cA.id);
      const r = await resolvePayeeAccount(t, cA.id, "wechat", 10000);
      assert(r.id === nullAcct.id && r.credentialRef === null, "① pool=0 退化 → 本校 NULL 账户自收（== prod 等价 P1）");

      // ①b 人工指定 + 池<2 → 拒绝（防客户端在退化态强制指定/跨收）
      let threwPool = false;
      try { await resolvePayeeAccount(t, cA.id, "wechat", 10000, { payeeAccountId: nullAcct.id }); } catch { threwPool = true; }
      assert(threwPool, "①b 人工指定但池<2 → 抛错（退化态不可强制指定）");
    });

    // ②~⑦ org2：cX/cZ 真实账户 + cW 仅 NULL；另建 org3 真实账户测跨 org
    await tx(async (t) => {
      const org2 = await t.organization.create({ data: { name: `${TAG}_O2`, code: `${TAG}_O2`, type: "direct", status: 1 }, select: { id: true } });
      const cX = await t.campus.create({ data: { name: `${TAG}_2X`, organizationId: org2.id, status: 1 }, select: { id: true } });
      const cZ = await t.campus.create({ data: { name: `${TAG}_2Z`, organizationId: org2.id, status: 1 }, select: { id: true } });
      const cW = await t.campus.create({ data: { name: `${TAG}_2W`, organizationId: org2.id, status: 1 }, select: { id: true } });
      const org3 = await t.organization.create({ data: { name: `${TAG}_O3`, code: `${TAG}_O3`, type: "direct", status: 1 }, select: { id: true } });
      const cO = await t.campus.create({ data: { name: `${TAG}_3O`, organizationId: org3.id, status: 1 }, select: { id: true } });
      ids.push(org2.id, cX.id, cZ.id, cW.id, org3.id, cO.id);

      // ② 先只放 1 个真实账户 → pool=1 退化（cW 本校 NULL）
      const acctX = await t.merchantAccount.create({ data: { campusId: cX.id, organizationId: org2.id, channel: "wechat", name: `${TAG}_2XR`, credentialRef: "REFX", weight: 5, status: 1 }, select: { id: true } });
      const wNull = await t.merchantAccount.create({ data: { campusId: cW.id, organizationId: org2.id, channel: "wechat", name: `${TAG}_2WN`, credentialRef: null, status: 1 }, select: { id: true } });
      const r2 = await resolvePayeeAccount(t, cW.id, "wechat", 10000);
      assert(r2.id === wNull.id, "② pool=1 退化 → 本校 cW NULL 账户（单真实账户不代收别人）");

      // 加第 2 个真实账户 → pool=2 轮换
      const acctZ = await t.merchantAccount.create({ data: { campusId: cZ.id, organizationId: org2.id, channel: "wechat", name: `${TAG}_2ZR`, credentialRef: "REFZ", weight: 10, status: 1 }, select: { id: true } });

      // ③ 本校优先自收：bookingCampus=cX → acctX
      const r3 = await resolvePayeeAccount(t, cX.id, "wechat", 10000);
      assert(r3.id === acctX.id, "③ pool=2 本校优先自收 → cX 真实账户");

      // ④ 代收：bookingCampus=cW（无真实账户）→ 实收都 0 → 权重高者 acctZ(10>5)
      const r4 = await resolvePayeeAccount(t, cW.id, "wechat", 10000);
      assert(r4.id === acctZ.id && r4.campusId === cZ.id, "④ pool=2 代收 cW → 权重高的 cZ 真实账户（代收）");

      // ⑤ 人工指定：强制 acctX
      const r5 = await resolvePayeeAccount(t, cW.id, "wechat", 10000, { payeeAccountId: acctX.id });
      assert(r5.id === acctX.id, "⑤ 人工指定覆盖 → acctX");

      // ⑥ 跨 org 红线：org3 账户被 org2 下单指定 → 抛错
      const acctO = await t.merchantAccount.create({ data: { campusId: cO.id, organizationId: org3.id, channel: "wechat", name: `${TAG}_3OR`, credentialRef: "REFO", status: 1 }, select: { id: true } });
      otherOrgAcct = acctO.id;
      let threw = false;
      try { await resolvePayeeAccount(t, cX.id, "wechat", 10000, { payeeAccountId: acctO.id }); } catch { threw = true; }
      assert(threw, "⑥ 跨 org 人工指定 → 抛错（资金红线）");

      // ⑦ 跨 org 不入池：cX 下单池仅 org2 的 X/Z，org3 的 O 不参与 → 本校自收仍 acctX
      const r7 = await resolvePayeeAccount(t, cX.id, "wechat", 10000);
      assert(r7.id === acctX.id && r7.organizationId === org2.id, "⑦ 跨 org 真实账户不入池");

      // ⑧ 人工指定 NULL-credentialRef 账户（同 org/同 channel/启用，但不在真实候选池）→ 拒绝（防绕过池成员规则造假账）
      let threwNull = false;
      try { await resolvePayeeAccount(t, cX.id, "wechat", 10000, { payeeAccountId: wNull.id }); } catch { threwNull = true; }
      assert(threwNull, "⑧ 人工指定 NULL-credentialRef 账户（不在候选池）→ 抛错");

      // ⑨ pool≥2 且全部触限额 → 明确抛错（不兜底退回本校继续收款，Codex #high）。
      //    给 cX/cZ 两真实账户都设月限额 1 分、各已收 1 分 → 任何金额都越限 → 全不可用。
      await t.merchantAccount.update({ where: { id: acctX.id }, data: { monthlyLimitCents: 1 } });
      await t.merchantAccount.update({ where: { id: acctZ.id }, data: { monthlyLimitCents: 1 } });
      // 造各 1 分已收（status=10）让两账户都达限——直接建最小 Payment（无 order/deposit，loadAccountStats 只按 payeeAccountId+status+successTime 聚合）
      await t.payment.create({ data: { no: `${TAG}_PX`, price: 1, status: 10, payMethod: "wechat", successTime: new Date(), organizationId: org2.id, payeeAccountId: acctX.id, payeeCampusId: cX.id, payeeOrgId: org2.id } });
      await t.payment.create({ data: { no: `${TAG}_PZ`, price: 1, status: 10, payMethod: "wechat", successTime: new Date(), organizationId: org2.id, payeeAccountId: acctZ.id, payeeCampusId: cZ.id, payeeOrgId: org2.id } });
      let threwLimit = false;
      try { await resolvePayeeAccount(t, cX.id, "wechat", 100); } catch { threwLimit = true; }
      assert(threwLimit, "⑨ pool≥2 全触限额 → 抛错（不兜底绕过限额）");

      // ⑩ 人工指定已达限额账户（acctX 限额 1、已收 1）→ 抛错（手动指定不绕过限额，Codex stop-review）
      let threwForcedLimit = false;
      try { await resolvePayeeAccount(t, cX.id, "wechat", 100, { payeeAccountId: acctX.id }); } catch { threwForcedLimit = true; }
      assert(threwForcedLimit, "⑩ 人工指定已达限额账户 → 抛错（手动指定受限额硬约束）");
    });
  } finally {
    await tx(async (t) => {
      await t.payment.deleteMany({ where: { no: { startsWith: TAG } } }); // 先删 payment（FK 引用 merchantAccount）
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
