/**
 * dev 验证：多商户下单接入 + 回调 accountId 校验（plan_payment_multi_merchant.md §10 步骤5+6）
 *
 * 手法：本地 tsx 直接 import 真实 createWechatPayment / handleWechatNotify，连 dev DB，
 *       自建 org+campus(含/不含收款账户)+student+order fixture → 调真实下单/回调 → 断言 → 硬删清理。
 *       dev createNativeOrder 短路 mock（不真实调微信），故能安全端到端跑下单链路。
 *
 * 覆盖：
 *   ① 下单落 payee 字段：Payment.payeeAccountId/payeeCampusId/payeeOrgId = 选中的本校账户
 *   ② 缺账户校区下单 → 明确报错（不静默跨收/回退全局）
 *   ③ 回调 accountId 不匹配 → 拒绝（防 A 商户回调地址推进 B 的支付）
 *   ④ 回调 accountId 匹配 → 正常推进 status→10
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-merchant-payment-dev.mts
 */
import { readFileSync } from "node:fs";

// 注入 dev env（先于任何业务 import）
for (const line of readFileSync(".env.development.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.CHROMIUM_TOKEN ||= "verify-dummy-token-0123456789";

const fails: string[] = [];
const ok = (m: string) => console.log(`  ✅ ${m}`);
const bad = (m: string) => { console.log(`  ❌ ${m}`); fails.push(m); };
const assert = (c: boolean, m: string) => (c ? ok(m) : bad(m));

const TAG = `__T_MPAY_${Date.now()}`;

/** 构造微信回调对象（已解密 notifyData 形态） */
function wechatNotify(outTradeNo: string, txId: string, amountTotal: number) {
  return {
    mchid: "1", appid: "wx", out_trade_no: outTradeNo, transaction_id: txId,
    trade_type: "NATIVE", trade_state: "SUCCESS", trade_state_desc: "OK",
    bank_type: "OTHERS", success_time: new Date().toISOString(), payer: { openid: "o" },
    amount: { total: amountTotal, payer_total: amountTotal, currency: "CNY" },
  };
}

async function main() {
  const { createWechatPayment, handleWechatNotify } = await import("@/services/finance-payment.service");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  const { prisma } = await import("@/lib/prisma");

  const bypass = <T>(fn: () => Promise<T>) => runWithRlsBypass(fn);
  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const tx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));
  const ALL_ORG = { orgScopeAll: true, orgIds: [] as string[] };

  let orderId = "";
  let orderNoAcctId = "";
  try {
    const fx = await tx(async (t) => {
      const org = await t.organization.create({ data: { name: `${TAG}_Org`, code: `${TAG}_O`, type: "franchisee", status: 1 }, select: { id: true } });
      const campusW = await t.campus.create({ data: { name: `${TAG}_Cw`, organizationId: org.id, status: 1 }, select: { id: true } });
      const campusN = await t.campus.create({ data: { name: `${TAG}_Cn`, organizationId: org.id, status: 1 }, select: { id: true } });
      // 本校两个微信账户：acctW（下单会选 createdAt 最早的）+ acctOther（测 accountId 不匹配）
      const acctW = await t.merchantAccount.create({ data: { campusId: campusW.id, organizationId: org.id, channel: "wechat", name: `${TAG}_AcctW`, credentialRef: "ZHUHAI", status: 1 }, select: { id: true } });
      const acctOther = await t.merchantAccount.create({ data: { campusId: campusW.id, organizationId: org.id, channel: "wechat", name: `${TAG}_AcctO`, credentialRef: "ZHONGSHAN", status: 1 }, select: { id: true } });
      const stu = await t.student.create({ data: { name: `${TAG}_Stu`, campusId: campusW.id, organizationId: org.id }, select: { id: true } });
      const order = await t.order.create({ data: { no: `${TAG}_ORD`, studentId: stu.id, campusId: campusW.id, organizationId: org.id, status: 0, approvalStatus: 1, businessType: "new", payPrice: 10 }, select: { id: true } });
      const stuN = await t.student.create({ data: { name: `${TAG}_StuN`, campusId: campusN.id, organizationId: org.id }, select: { id: true } });
      const orderN = await t.order.create({ data: { no: `${TAG}_ORDN`, studentId: stuN.id, campusId: campusN.id, organizationId: org.id, status: 0, approvalStatus: 1, businessType: "new", payPrice: 10 }, select: { id: true } });
      return { org, campusW, acctW, acctOther, order, orderN };
    });
    orderId = fx.order.id;
    orderNoAcctId = fx.orderN.id;

    console.log(`\n=== ① 下单落 payee 字段（选本校 createdAt 最早的微信账户）===`);
    const res = await bypass(() => createWechatPayment(fx.order.id, ALL_ORG));
    const pay = await tx((t) => t.payment.findUniqueOrThrow({ where: { id: res.paymentId }, select: { no: true, payeeAccountId: true, payeeCampusId: true, payeeOrgId: true, channelOrderNo: true } }));
    assert(pay.payeeAccountId === fx.acctW.id, `payeeAccountId = 本校账户 acctW（实得 ${pay.payeeAccountId === fx.acctW.id ? "✓" : pay.payeeAccountId}）`);
    assert(pay.payeeCampusId === fx.campusW.id, `payeeCampusId = 下单校区`);
    assert(pay.payeeOrgId === fx.org.id, `payeeOrgId = 校区所属 org`);
    assert(!!pay.channelOrderNo?.startsWith("MOCK_QRCODE_DEV"), `dev mock 下单未真实调微信（codeUrl=${pay.channelOrderNo?.slice(0, 24)}…）`);

    console.log(`\n=== ② 缺账户校区下单 → 明确报错 ===`);
    let noAcctErr = "";
    try { await bypass(() => createWechatPayment(fx.orderN.id, ALL_ORG)); } catch (e) { noAcctErr = e instanceof Error ? e.message : String(e); }
    assert(noAcctErr.includes("未配置微信收款账户"), `缺账户报错（不静默跨收）：「${noAcctErr}」`);

    console.log(`\n=== ③ 回调 accountId 不匹配 → 拒绝 ===`);
    let mismatchErr = "";
    try { await bypass(() => handleWechatNotify(wechatNotify(pay.no, "wx_tid_mm", 10) as never, fx.acctOther.id)); } catch (e) { mismatchErr = e instanceof Error ? e.message : String(e); }
    assert(mismatchErr.includes("回调收款账户不匹配"), `错误 accountId 被拒（防跨商户推进）：「${mismatchErr}」`);
    const stillUnpaid = await tx((t) => t.payment.findUniqueOrThrow({ where: { id: res.paymentId }, select: { status: true } }));
    assert(stillUnpaid.status === 0, `被拒后支付单仍 status=0（未误推进，实得 ${stillUnpaid.status}）`);

    console.log(`\n=== ④ 回调 accountId 匹配 → 正常推进 status→10 ===`);
    await bypass(() => handleWechatNotify(wechatNotify(pay.no, "wx_tid_ok", 10) as never, fx.acctW.id));
    const paid = await tx((t) => t.payment.findUniqueOrThrow({ where: { id: res.paymentId }, select: { status: true } }));
    assert(paid.status === 10, `正确 accountId 推进支付单 status→10（实得 ${paid.status}）`);
  } finally {
    await tx(async (t) => {
      const orderIds = [orderId, orderNoAcctId].filter(Boolean);
      if (orderIds.length) {
        const pays = await t.payment.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } });
        for (const pid of pays.map((x) => x.id)) await t.outboxEvent.deleteMany({ where: { payload: { path: ["paymentId"], equals: pid } } });
        await t.classHour.deleteMany({ where: { orderId: { in: orderIds } } });
        await t.orderStatusLog.deleteMany({ where: { orderId: { in: orderIds } } });
        await t.payment.deleteMany({ where: { orderId: { in: orderIds } } });
      }
      await t.order.deleteMany({ where: { no: { startsWith: TAG } } });
      await t.student.deleteMany({ where: { name: { startsWith: TAG } } });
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
  console.log(`🎉 全部通过（多商户下单落 payee + 缺账户报错 + 回调 accountId 双向校验）`);
}

main().catch((e) => { console.error("脚本异常:", e?.stack || e?.message || e); process.exit(1); });
