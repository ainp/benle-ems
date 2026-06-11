// P2-B 跨实体清分台账写入（plan_payment_multi_merchant §14）
//
// 同 org 内「B 代 A 收款」产生往来款（B 欠 A）。抽到独立模块避免
// finance-payment ↔ finance-refund 服务间循环依赖加深。
//
// 账实一致铁律（§11.2）：四道守卫缺一不写。当前 prod 无 ≥2 真实独立账户 →
// 数据驱动退化为本校自收 → 守卫②/④ 不通过 → 台账自然零行，绝不产生假账。
//
// 范围：仅 online（微信/支付宝，+dev mock）有真实 payee 账户，纳入代收追踪。
// offline（现金/转账凭证）无 payee 账户模型——系统无从得知线下转账实际进了哪个法人的账户，
// 故 offline 一律按本校自收、不进清分（payeeAccountId/payeeCampusId 恒 null，守卫①/④ 天然拦截）。
// 未来若要支持 offline 代收，需先给线下凭证提交增加「实收法人」录入字段，再在此放开。

import { runScopedTx } from "@/lib/prisma-rls-context";

type ScopedTxClient = Parameters<Parameters<typeof runScopedTx>[0]>[0];

/**
 * 支付成功（实收在账，status→10）时记一笔「B 代 A 收」往来款（direction=1）。
 * 守卫：① 有记账校区 ② 实收方≠记账方（否则本校自收）③ 收款 org===记账 org（跨集团红线）
 *      ④ 收款账户为真实独立账户（credentialRef 非空，共享全局 NULL 账户不算代收）
 * 幂等：@@unique([paymentId, direction]) + upsert update:{}，多次回调/重对账只记一条。
 */
export async function recordInterEntitySettlement(tx: ScopedTxClient, paymentId: string): Promise<void> {
  const p = await tx.payment.findUnique({
    where: { id: paymentId },
    select: {
      price: true, payMethod: true, organizationId: true,
      payeeCampusId: true, payeeOrgId: true, successTime: true, createdAt: true,
      order: { select: { campusId: true } },
      deposit: { select: { campusId: true } },
      payeeAccount: { select: { credentialRef: true } },
    },
  });
  if (!p) return;
  const bookingCampusId = p.order?.campusId ?? p.deposit?.campusId ?? null;
  if (!bookingCampusId || !p.payeeCampusId) return;               // 守卫①
  if (p.payeeCampusId === bookingCampusId) return;                // 守卫②本校自收
  if (!p.payeeOrgId || p.payeeOrgId !== p.organizationId) return; // 守卫③跨集团红线
  if (!p.payeeAccount?.credentialRef) return;                     // 守卫④真实独立账户

  const channel = p.payMethod ?? "other";
  const periodMonth = (p.successTime ?? p.createdAt).toISOString().slice(0, 7);

  await tx.interEntitySettlement.upsert({
    where: { paymentId_direction: { paymentId, direction: 1 } },
    create: {
      organizationId: p.organizationId,
      payeeCampusId: p.payeeCampusId,
      oweToCampusId: bookingCampusId,
      paymentId,
      direction: 1,
      amountCents: p.price,
      channel,
      periodMonth,
      status: 1,
    },
    update: {}, // 幂等空更新
  });
}

/**
 * 退款执行（含部分退）时记冲销往来款（direction=-1，A 退回 B）。
 * 仅当该支付存在代收行（direction=1）才冲销；否则本校自收无往来。
 * 按 refundId 幂等（uq_inter_settlement_refund），一笔支付多次部分退各记一条。
 * periodMonth 取冲销当月（退款现金实际流出月）。
 */
export async function reverseInterEntitySettlement(
  tx: ScopedTxClient,
  paymentId: string,
  refundId: string,
  refundAmountCents: number,
): Promise<void> {
  if (refundAmountCents <= 0) return;
  const charge = await tx.interEntitySettlement.findUnique({
    where: { paymentId_direction: { paymentId, direction: 1 } },
    select: { organizationId: true, payeeCampusId: true, oweToCampusId: true, channel: true },
  });
  if (!charge) return; // 非代收支付，无往来款可冲销

  const periodMonth = new Date().toISOString().slice(0, 7);
  await tx.interEntitySettlement.upsert({
    where: { refundId },
    create: {
      organizationId: charge.organizationId,
      payeeCampusId: charge.payeeCampusId,
      oweToCampusId: charge.oweToCampusId,
      refundId,
      direction: -1,
      amountCents: refundAmountCents,
      channel: charge.channel,
      periodMonth,
      status: 1,
    },
    update: {}, // 幂等空更新
  });
}
