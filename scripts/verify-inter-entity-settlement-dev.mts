/**
 * dev 验证：P2-B 跨实体清分台账（plan_payment_multi_merchant.md §14）
 *
 * 手法：tsx 直接 import 生产 helper recordInterEntitySettlement / reverseInterEntitySettlement
 *       （= 支付/退款 hook 内联调用的同一函数，无额外逻辑，故为忠实验证）+ 月结视图聚合。
 *       自建双 org + 校区 + 真实/NULL 凭证 MerchantAccount + 多种归属 Payment → 断言 → 硬删清理。
 *
 * 覆盖（账实一致四道守卫 + 幂等 + 冲销 + 视图）：
 *   ① 真实代收（payee≠记账 + 同 org + credentialRef 非空）→ 写 direction=1 一条
 *   ② 本校自收（payee==记账）→ 不写
 *   ③ 跨集团（payeeOrg≠记账 org）→ 不写（资金红线）
 *   ④ 共享全局账户（credentialRef=null）→ 不写（数据驱动退化）
 *   ⑤ 代收登记幂等：重复 record 仍一条
 *   ⑥ 全额退冲销 → direction=-1 一条，pair 净欠=0
 *   ⑦ 部分退两次（不同 refundId）→ 两条 -1，金额累加
 *   ⑧ 冲销幂等：同 refundId 重复 → 仍一条
 *   ⑨ 非代收支付退款 → 无冲销行
 *   ⑩ 月结视图聚合 grossCharge / grossReversal / netOwed 正确
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-inter-entity-settlement-dev.mts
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

const TAG = `__T_SETTLE_${Date.now()}`;
const now = new Date();
const range = { from: new Date(now.getTime() - 5 * 60_000), to: new Date(now.getTime() + 5 * 60_000) };

async function main() {
  const { recordInterEntitySettlement, reverseInterEntitySettlement } = await import("@/lib/inter-entity-settlement");
  const { getInterEntitySettlementView } = await import("@/services/report-finance.service");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  const bypass = <T>(fn: () => Promise<T>) => runWithRlsBypass(fn);
  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const tx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));

  let ids: { org: string; org2: string; cA: string; cB: string; cC: string } | null = null;
  // 各场景的 payment id
  let pCharge = "", pSelf = "", pCrossOrg = "", pNullRef = "";

  // 查某支付的清分行
  const rowsOf = (paymentId: string) =>
    bypass(() => runScopedTx((t) => t.interEntitySettlement.findMany({ where: { paymentId }, orderBy: { createdAt: "asc" } })));
  const reversalRowsOf = (refundIdPrefix: string) =>
    bypass(() => runScopedTx((t) => t.interEntitySettlement.findMany({ where: { refundId: { startsWith: refundIdPrefix } }, orderBy: { createdAt: "asc" } })));

  try {
    const fx = await tx(async (t) => {
      const org = await t.organization.create({ data: { name: `${TAG}_O1`, code: `${TAG}_C1`, type: "direct", status: 1 }, select: { id: true } });
      const org2 = await t.organization.create({ data: { name: `${TAG}_O2`, code: `${TAG}_C2`, type: "franchise", status: 1 }, select: { id: true } });
      const cA = await t.campus.create({ data: { name: `${TAG}_A`, organizationId: org.id, status: 1 }, select: { id: true } });
      const cB = await t.campus.create({ data: { name: `${TAG}_B`, organizationId: org.id, status: 1 }, select: { id: true } });
      const cC = await t.campus.create({ data: { name: `${TAG}_C`, organizationId: org2.id, status: 1 }, select: { id: true } });
      const stu = await t.student.create({ data: { name: `${TAG}_S`, campusId: cA.id, organizationId: org.id }, select: { id: true } });

      // 真实独立账户（B，credentialRef 非空）+ 共享全局账户（B，credentialRef=null）
      const acctReal = await t.merchantAccount.create({ data: { name: `${TAG}_acctReal`, campusId: cB.id, organizationId: org.id, channel: "wechat", status: 1, credentialRef: `${TAG}_REF` }, select: { id: true } });
      const acctNull = await t.merchantAccount.create({ data: { name: `${TAG}_acctNull`, campusId: cB.id, organizationId: org.id, channel: "wechat", status: 1, credentialRef: null }, select: { id: true } });
      const acctC = await t.merchantAccount.create({ data: { name: `${TAG}_acctC`, campusId: cC.id, organizationId: org2.id, channel: "wechat", status: 1, credentialRef: `${TAG}_REFC` }, select: { id: true } });

      const mkOrder = (no: string, campusId: string, orgId: string, pay: number) =>
        t.order.create({ data: { no, studentId: stu.id, campusId, organizationId: orgId, status: 10, approvalStatus: 1, businessType: "new", payPrice: pay, payTime: now }, select: { id: true } });
      // 记账归属均为 org/cA；payee 不同造各场景
      const oCharge = await mkOrder(`${TAG}_OC`, cA.id, org.id, 1000);
      const oSelf = await mkOrder(`${TAG}_OS`, cA.id, org.id, 200);
      const oCross = await mkOrder(`${TAG}_OX`, cA.id, org.id, 300);
      const oNull = await mkOrder(`${TAG}_ON`, cA.id, org.id, 400);
      const oOff = await mkOrder(`${TAG}_OFF`, cA.id, org.id, 500);

      const mkPay = (no: string, orderId: string, price: number, payeeCampusId: string, payeeOrgId: string, payeeAccountId: string) =>
        t.payment.create({ data: { no, orderId, bizType: "order", payMethod: "wechat", price, status: 10, successTime: now, organizationId: org.id, payeeCampusId, payeeOrgId, payeeAccountId }, select: { id: true } });
      const a = await mkPay(`${TAG}_PC`, oCharge.id, 1000, cB.id, org.id, acctReal.id); // ① B 代 A 收（真实账户）
      const b = await mkPay(`${TAG}_PS`, oSelf.id, 200, cA.id, org.id, acctReal.id);     // ② A 自收
      const c = await mkPay(`${TAG}_PX`, oCross.id, 300, cC.id, org2.id, acctC.id);      // ③ 跨 org（payeeOrg=org2）
      const d = await mkPay(`${TAG}_PN`, oNull.id, 400, cB.id, org.id, acctNull.id);     // ④ NULL 凭证账户
      // ④b offline 风格：有记账订单（booking=A）但无 payee 字段（payeeAccountId/payeeCampusId/payeeOrgId 全 null）
      const e = await t.payment.create({ data: { no: `${TAG}_POFF`, orderId: oOff.id, bizType: "order", payMethod: "offline", subChannel: "wechat", price: 500, status: 10, successTime: now, organizationId: org.id }, select: { id: true } });
      return { org: org.id, org2: org2.id, cA: cA.id, cB: cB.id, cC: cC.id, a: a.id, b: b.id, c: c.id, d: d.id, e: e.id };
    });
    ids = fx;
    pCharge = fx.a; pSelf = fx.b; pCrossOrg = fx.c; pNullRef = fx.d;

    console.log(`\n=== ① 真实代收 → 写 direction=1 ===`);
    await tx((t) => recordInterEntitySettlement(t, pCharge));
    let chargeRows = await rowsOf(pCharge);
    assert(chargeRows.length === 1 && chargeRows[0].direction === 1, `代收行存在且 direction=1（实得 ${chargeRows.length} 行）`);
    assert(chargeRows[0]?.amountCents === 1000, `amountCents=1000（实得 ${chargeRows[0]?.amountCents}）`);
    assert(chargeRows[0]?.payeeCampusId === fx.cB && chargeRows[0]?.oweToCampusId === fx.cA, `payee=B 代收，oweTo=A 记账`);
    assert(chargeRows[0]?.organizationId === fx.org, `organizationId=记账 org`);

    console.log(`\n=== ② 本校自收 → 不写 ===`);
    await tx((t) => recordInterEntitySettlement(t, pSelf));
    assert((await rowsOf(pSelf)).length === 0, `A 自收无清分行`);

    console.log(`\n=== ③ 跨集团 → 不写（资金红线）===`);
    await tx((t) => recordInterEntitySettlement(t, pCrossOrg));
    assert((await rowsOf(pCrossOrg)).length === 0, `跨 org 代收被守卫拦截，无清分行`);

    console.log(`\n=== ④ 共享全局账户（credentialRef=null）→ 不写（退化）===`);
    await tx((t) => recordInterEntitySettlement(t, pNullRef));
    assert((await rowsOf(pNullRef)).length === 0, `NULL 凭证账户不构成代收，无清分行`);

    console.log(`\n=== ④b offline 风格（无 payee 字段）→ 不写（offline 明确出范围）===`);
    await tx((t) => recordInterEntitySettlement(t, ids!.e));
    assert((await rowsOf(ids!.e)).length === 0, `offline 单无 payeeCampusId/账户 → 守卫拦截，无清分行（防 Codex 抓的死代码假账）`);

    console.log(`\n=== ⑤ 代收登记幂等 ===`);
    await tx((t) => recordInterEntitySettlement(t, pCharge));
    await tx((t) => recordInterEntitySettlement(t, pCharge));
    chargeRows = await rowsOf(pCharge);
    assert(chargeRows.filter((r) => r.direction === 1).length === 1, `重复 record 仍仅一条代收行`);

    console.log(`\n=== ⑥ 全额退冲销 → direction=-1 ===`);
    const rfFull = `${TAG}_RF_FULL`;
    await tx((t) => reverseInterEntitySettlement(t, pCharge, rfFull, 1000));
    const fullRev = await reversalRowsOf(rfFull);
    assert(fullRev.length === 1 && fullRev[0].direction === -1 && fullRev[0].amountCents === 1000, `全额冲销一条 -1，金额=1000`);
    assert(fullRev[0]?.payeeCampusId === fx.cB && fullRev[0]?.oweToCampusId === fx.cA, `冲销行沿用代收行的法人对`);

    console.log(`\n=== ⑦ 部分退两次（不同 refundId）===`);
    // 另起一个代收支付做部分退，避免与全额退叠加
    const fx2 = await tx(async (t) => {
      const stu = await t.student.findFirst({ where: { name: { startsWith: TAG } }, select: { id: true } });
      const o2 = await t.order.create({ data: { no: `${TAG}_OC2`, studentId: stu!.id, campusId: ids!.cA, organizationId: ids!.org, status: 10, approvalStatus: 1, businessType: "new", payPrice: 500, payTime: now }, select: { id: true } });
      const acct = await t.merchantAccount.findFirst({ where: { credentialRef: `${TAG}_REF` }, select: { id: true } });
      const p2 = await t.payment.create({ data: { no: `${TAG}_PC2`, orderId: o2.id, bizType: "order", payMethod: "wechat", price: 500, status: 10, successTime: now, organizationId: ids!.org, payeeCampusId: ids!.cB, payeeOrgId: ids!.org, payeeAccountId: acct!.id }, select: { id: true } });
      return { p2: p2.id };
    });
    await tx((t) => recordInterEntitySettlement(t, fx2.p2));
    await tx((t) => reverseInterEntitySettlement(t, fx2.p2, `${TAG}_RP_1`, 200));
    await tx((t) => reverseInterEntitySettlement(t, fx2.p2, `${TAG}_RP_2`, 150));
    const partRev = await reversalRowsOf(`${TAG}_RP_`);
    assert(partRev.length === 2, `两次部分退记两条 -1（实得 ${partRev.length}）`);
    assert(partRev.reduce((s, r) => s + r.amountCents, 0) === 350, `部分退冲销累计=200+150=350（实得 ${partRev.reduce((s, r) => s + r.amountCents, 0)}）`);

    console.log(`\n=== ⑧ 冲销幂等（同 refundId）===`);
    await tx((t) => reverseInterEntitySettlement(t, fx2.p2, `${TAG}_RP_1`, 200));
    assert((await reversalRowsOf(`${TAG}_RP_`)).length === 2, `同 refundId 重复 reverse 仍两条`);

    console.log(`\n=== ⑨ 非代收支付退款 → 无冲销行 ===`);
    await tx((t) => reverseInterEntitySettlement(t, pSelf, `${TAG}_RSELF`, 200));
    assert((await reversalRowsOf(`${TAG}_RSELF`)).length === 0, `本校自收支付无代收行可冲销`);

    console.log(`\n=== ⑩ 月结视图聚合 ===`);
    const view = await bypass(() => getInterEntitySettlementView({ range, campusId: fx.cB }));
    // pCharge: charge 1000 + 退 1000；fx2.p2: charge 500 + 退 350 → 同一 pair (B→A)
    const pair = view.rows.find((r) => r.payeeCampusId === fx.cB && r.oweToCampusId === fx.cA);
    assert(!!pair, `视图含 B→A 法人对`);
    assert(pair?.grossCharge === 1500, `grossCharge=1000+500=1500（实得 ${pair?.grossCharge}）`);
    assert(pair?.grossReversal === 1350, `grossReversal=1000+200+150=1350（实得 ${pair?.grossReversal}）`);
    assert(pair?.netOwed === 150, `netOwed=1500-1350=150（实得 ${pair?.netOwed}）`);
    assert(pair?.payeeCampusName !== fx.cB && pair?.oweToCampusName !== fx.cA, `校区名已补全（非裸 id）`);
  } finally {
    if (ids) {
      await tx(async (t) => {
        await t.interEntitySettlement.deleteMany({ where: { OR: [{ payeeCampusId: { in: [ids!.cB, ids!.cC] } }, { refundId: { startsWith: TAG } }] } });
        await t.payment.deleteMany({ where: { no: { startsWith: TAG } } });
        await t.merchantAccount.deleteMany({ where: { OR: [{ credentialRef: { startsWith: TAG } }, { campusId: { in: [ids!.cA, ids!.cB, ids!.cC] } }] } });
        await t.order.deleteMany({ where: { no: { startsWith: TAG } } });
        await t.student.deleteMany({ where: { name: { startsWith: TAG } } });
        await t.campus.deleteMany({ where: { id: { in: [ids!.cA, ids!.cB, ids!.cC] } } });
        await t.organization.deleteMany({ where: { id: { in: [ids!.org, ids!.org2] } } });
      });
      console.log("\n🧹 fixture 已清理");
    }
  }

  console.log(fails.length ? `\n❌ ${fails.length} 项失败` : `\n✅ 全部通过`);
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
