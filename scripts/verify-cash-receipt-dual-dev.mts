/**
 * dev 验证：P2-C 实收现金双口径（plan_payment_multi_merchant.md §12）
 *
 * 手法：tsx 直接 import getCashReceiptDualView / getRevenueByCampus，连 dev DB，
 *       自建 org + 2 校区 A/B + 3 笔已支付 Payment（A自收 / B代A收 / B自收）→ 断言 → 硬删清理。
 *
 * 覆盖：
 *   ① 双口径总额恒等（totalBooking == totalCash）
 *   ② 记账归属口径：A 含被 B 代收那笔（booking 跟随 order.campusId）
 *   ③ 实收现金口径：B 含代 A 收那笔（cash 跟随 payeeCampusId）
 *   ④ 净往来 net = cash - booking：A<0（被代收）/ B>0（代收）
 *   ⑤ 记账营收口径 getRevenueByCampus 不受 payee 影响（仍按 order.campusId）
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-cash-receipt-dual-dev.mts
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

const TAG = `__T_CASH_${Date.now()}`;
const now = new Date();
const range = { from: new Date(now.getTime() - 5 * 60_000), to: new Date(now.getTime() + 5 * 60_000) };

async function main() {
  const { getCashReceiptDualView, getRevenueByCampus } = await import("@/services/report-finance.service");
  const { runWithRlsBypass, runScopedTx } = await import("@/lib/prisma-rls-context");
  const bypass = <T>(fn: () => Promise<T>) => runWithRlsBypass(fn);
  type Tx = Parameters<Parameters<typeof runScopedTx>[0]>[0];
  const tx = <T>(fn: (t: Tx) => Promise<T>) => runWithRlsBypass(() => runScopedTx(fn));

  let ids: { org: string; cA: string; cB: string } | null = null;
  try {
    const fx = await tx(async (t) => {
      const org = await t.organization.create({ data: { name: `${TAG}_Org`, code: `${TAG}_O`, type: "direct", status: 1 }, select: { id: true } });
      const cA = await t.campus.create({ data: { name: `${TAG}_A`, organizationId: org.id, status: 1 }, select: { id: true } });
      const cB = await t.campus.create({ data: { name: `${TAG}_B`, organizationId: org.id, status: 1 }, select: { id: true } });
      const stuA = await t.student.create({ data: { name: `${TAG}_SA`, campusId: cA.id, organizationId: org.id }, select: { id: true } });
      const stuB = await t.student.create({ data: { name: `${TAG}_SB`, campusId: cB.id, organizationId: org.id }, select: { id: true } });

      // 3 个订单（payment.orderId @unique → 一单一付）
      const mkOrder = (no: string, campusId: string, stuId: string, pay: number) =>
        t.order.create({ data: { no, studentId: stuId, campusId, organizationId: org.id, status: 10, approvalStatus: 1, businessType: "new", payPrice: pay, payTime: now }, select: { id: true } });
      const oA1 = await mkOrder(`${TAG}_OA1`, cA.id, stuA.id, 100);
      const oA2 = await mkOrder(`${TAG}_OA2`, cA.id, stuA.id, 300);
      const oB1 = await mkOrder(`${TAG}_OB1`, cB.id, stuB.id, 50);

      // 3 笔已支付 Payment（status=10），payeeCampusId 决定实收归属
      const mkPay = (no: string, orderId: string, price: number, payeeCampusId: string) =>
        t.payment.create({ data: { no, orderId, bizType: "order", price, status: 10, successTime: now, organizationId: org.id, payeeCampusId, payeeOrgId: org.id }, select: { id: true } });
      await mkPay(`${TAG}_PA1`, oA1.id, 100, cA.id); // A 自收
      await mkPay(`${TAG}_PA2`, oA2.id, 300, cB.id); // B 代 A 收
      await mkPay(`${TAG}_PB1`, oB1.id, 50, cB.id);  // B 自收
      return { org: org.id, cA: cA.id, cB: cB.id };
    });
    ids = fx;

    console.log(`\n=== ① 双口径总额恒等 ===`);
    const view = await bypass(() => getCashReceiptDualView({ range }));
    assert(view.totalBooking === view.totalCash, `totalBooking(${view.totalBooking}) == totalCash(${view.totalCash})`);

    const rowA = view.rows.find((r) => r.campusId === fx.cA);
    const rowB = view.rows.find((r) => r.campusId === fx.cB);
    assert(!!rowA && !!rowB, "校区 A、B 均出现在双口径行中");

    console.log(`\n=== ② 记账归属口径（A 含被代收那笔）===`);
    assert(rowA?.bookingRevenue === 400, `A.bookingRevenue = 100+300 = 400（实得 ${rowA?.bookingRevenue}）`);
    assert(rowA?.cashReceipt === 100, `A.cashReceipt = 仅自收 100（实得 ${rowA?.cashReceipt}）`);

    console.log(`\n=== ③ 实收现金口径（B 含代 A 收那笔）===`);
    assert(rowB?.cashReceipt === 350, `B.cashReceipt = 代收300 + 自收50 = 350（实得 ${rowB?.cashReceipt}）`);
    assert(rowB?.bookingRevenue === 50, `B.bookingRevenue = 仅自身订单 50（实得 ${rowB?.bookingRevenue}）`);

    console.log(`\n=== ④ 净往来 net ===`);
    assert(rowA?.net === -300, `A.net = 100-400 = -300（被代收，应收回）`);
    assert(rowB?.net === 300, `B.net = 350-50 = +300（代收，应付出）`);

    console.log(`\n=== ⑤ 记账营收口径不受 payee 影响 ===`);
    const byCampus = await bypass(() => getRevenueByCampus({ range, campusId: fx.cA }));
    const exA = byCampus.find((r) => r.campusId === fx.cA);
    assert(exA?.reconciledRevenue === 400, `getRevenueByCampus(A) 已对账营收 = 400（按 order.campusId，含被代收单，实得 ${exA?.reconciledRevenue}）`);
  } finally {
    if (ids) {
      await tx(async (t) => {
        await t.payment.deleteMany({ where: { no: { startsWith: TAG } } });
        await t.order.deleteMany({ where: { no: { startsWith: TAG } } });
        await t.student.deleteMany({ where: { name: { startsWith: TAG } } });
        await t.campus.deleteMany({ where: { id: { in: [ids!.cA, ids!.cB] } } });
        await t.organization.deleteMany({ where: { id: ids!.org } });
      });
      console.log("\n🧹 fixture 已清理");
    }
  }

  console.log(fails.length ? `\n❌ ${fails.length} 项失败` : `\n✅ 全部通过`);
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
