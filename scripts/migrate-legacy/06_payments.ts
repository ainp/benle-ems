/**
 * 06_payments - 支付/定金迁移（Phase 5）：pay_order → Payment + pay_wallet → Deposit
 *
 * 依赖 idmap：01_org_campus(org/dept) · 03_students(student) · 05_orders(order)
 * 写 idmap：payment(旧pay_order.id→新) · deposit(旧student_id→新Deposit.id)
 *
 *   npx tsx scripts/migrate-legacy/06_payments.ts                 # dry-run + dev
 *   npx tsx scripts/migrate-legacy/06_payments.ts --apply         # 写 dev
 *   npx tsx scripts/migrate-legacy/06_payments.ts --prod --apply  # 写 prod
 *
 * 决策（tasks/explore_phase5_orders.md A + D）：
 *  - 渠道(A)：supervise → offline/national_supervise（第三方支付·全国监管平台）；
 *    wx_native → wechat；alipay_qr → alipay；null → 待支付(无渠道)。
 *  - 状态：pay_order.status 0→Payment 0(待支付) / 10→Payment 10(已支付)。
 *  - offline 且已支付 → reviewStatus=2(已通过)（历史单视为财务已核）。
 *  - 定金(D)：pay_wallet 当前 balance → Deposit。一学生多钱包 → 按 student 汇总 balance 建 1 条；
 *    仅 sum(balance)>0 建；freeze_price 不迁（全库为 0，无损）；流水(transaction)不搬。
 *  - 仅 dept_id=114；Payment 只给「已迁入的 Order」（05 idmap.order）建。
 */
import {
  parseEtlOptions, banner, getPrisma, getLegacyConn, IdMapStore,
  ensureProdBackup, runInTx, assertVisibleInTx,
} from "./lib/etl";
import { getCampusConfig } from "./campus-config";
import type { Prisma } from "@prisma/client";

// TARGET_DEPT/HQ_CODE 改由 main 内 opts.deptId + cfg.orgCode 提供（--dept 参数化）

/** pay_order.channel_code → 新支付方式（决策 A） */
function mapChannel(code: string | null): { payMethod: string | null; subChannel: string | null; channelCode: string | null } {
  switch (code) {
    case "supervise": return { payMethod: "offline", subChannel: "national_supervise", channelCode: "offline_national_supervise" };
    case "wx_native": return { payMethod: "wechat", subChannel: null, channelCode: "wechat_native" };
    case "alipay_qr": return { payMethod: "alipay", subChannel: null, channelCode: "alipay_qr" };
    case "mock": return { payMethod: "offline", subChannel: null, channelCode: "mock" }; // 测试渠道
    default: return { payMethod: null, subChannel: null, channelCode: null }; // null = 待支付
  }
}

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const num = (v: unknown): number => Math.round(Number(v) || 0);

async function main() {
  const opts = parseEtlOptions("06_payments");
  banner(opts);
  ensureProdBackup(opts);

  const cfg = getCampusConfig(opts.deptId);
  const TARGET_DEPT = opts.deptId;
  const HQ_CODE = cfg.orgCode;
  const idmap = new IdMapStore(opts.phase, opts.target, opts.deptId).load();
  const org = idmap.loadFrom("01_org_campus");
  const stu = idmap.loadFrom("03_students");
  const ord = idmap.loadFrom("05_orders");
  const orgId = org.org?.[HQ_CODE];
  const campusId = org.dept?.[String(TARGET_DEPT)];
  if (!orgId || !campusId) throw new Error("缺 01_org_campus idmap");
  if (!ord.order) throw new Error("缺 05_orders idmap，请先 apply 05_orders");
  const mapOrder = (legacyOrderId: unknown) => ord.order?.[String(legacyOrderId)];
  const mapStudent = (id: unknown) => stu.student?.[String(id)];

  const legacy = await getLegacyConn();
  // 珠峰订单 → pay_order_id 关联（仅取已迁入 Order 的）
  const [tos] = await legacy.query<any[]>(
    `SELECT id, pay_order_id FROM trade_order WHERE deleted=0 AND tenant_id=1 AND dept_id=${TARGET_DEPT} AND pay_order_id IS NOT NULL`,
  );
  const payOrderIdByLegacyOrder = new Map<string, string>(); // legacyOrderId → payOrderId
  const payOrderIds: string[] = [];
  for (const t of tos) {
    if (!mapOrder(t.id)) continue; // 该 order 未迁入（跨校区学生跳过）→ 不建 payment
    payOrderIdByLegacyOrder.set(String(t.id), String(t.pay_order_id));
    payOrderIds.push(String(t.pay_order_id));
  }
  const [payOrders] = payOrderIds.length
    ? await legacy.query<any[]>(`SELECT * FROM pay_order WHERE id IN (${payOrderIds.join(",")})`)
    : [[] as any[]];
  const payOrderById = new Map<string, any>(payOrders.map((p) => [String(p.id), p]));

  // 珠峰学生钱包，按 student 汇总 balance（一学生多钱包）
  const studentIds = Object.keys(stu.student ?? {});
  const [wallets] = studentIds.length
    ? await legacy.query<any[]>(
        `SELECT student_id, SUM(balance) bal FROM pay_wallet
         WHERE deleted=0 AND tenant_id=1 AND student_id IN (${studentIds.join(",")})
         GROUP BY student_id HAVING SUM(balance) > 0`)
    : [[] as any[]];
  await legacy.end();

  console.log(`\n珠峰: 待建 Payment ${payOrderIdByLegacyOrder.size}（已迁入Order）/ 有余额学生钱包 ${wallets.length}`);

  const stats = { payment: 0, deposit: 0, depositAmount: 0, channelDist: {} as Record<string, number>, statusDist: {} as Record<number, number> };
  const createdPaymentIds: string[] = [];

  const prisma = getPrisma(opts);
  try {
    await runInTx(prisma, opts, async (tx) => {
      // ---- Payment ----
      for (const [legacyOrderId, payOrderId] of payOrderIdByLegacyOrder) {
        const po = payOrderById.get(payOrderId);
        if (!po) continue;
        const orderId = mapOrder(legacyOrderId)!;
        const { payMethod, subChannel, channelCode } = mapChannel(po.channel_code);
        const payStatus = Number(po.status) === 10 ? 10 : 0;
        const reviewStatus = payMethod === "offline" && payStatus === 10 ? 2 : 0; // 线下已支付→财务已核
        stats.channelDist[po.channel_code ?? "null"] = (stats.channelDist[po.channel_code ?? "null"] ?? 0) + 1;
        stats.statusDist[payStatus] = (stats.statusDist[payStatus] ?? 0) + 1;

        // 幂等：idmap 优先；Payment.orderId @unique → 用 orderId 兜底
        let pid = idmap.get("payment", payOrderId);
        if (!pid) {
          const dup = await tx.payment.findUnique({ where: { orderId }, select: { id: true } });
          if (dup) pid = dup.id;
        }
        const data: Prisma.PaymentUncheckedCreateInput = {
          no: (po.no as string) || `P${po.id}`,
          bizType: "order",
          orderId,
          organizationId: orgId,
          price: num(po.price),
          status: payStatus,
          channelCode,
          channelOrderNo: (po.channel_order_no as string) || null,
          payMethod,
          subChannel,
          reviewStatus,
          reviewTime: reviewStatus === 2 ? toDate(po.success_time) : null,
          successTime: payStatus === 10 ? toDate(po.success_time) : null,
          expireTime: toDate(po.expire_time),
          createdAt: toDate(po.create_time) ?? new Date(),
        };
        let payment;
        if (pid) payment = await tx.payment.update({ where: { id: pid }, data });
        else payment = await tx.payment.create({ data });
        idmap.set("payment", payOrderId, payment.id);
        createdPaymentIds.push(payment.id);
        stats.payment++;
      }

      // ---- Deposit（钱包余额→定金；按学生汇总后 1 条） ----
      for (const w of wallets) {
        const studentId = mapStudent(w.student_id);
        if (!studentId) continue;
        const amount = num(w.bal);
        let did = idmap.get("deposit", w.student_id);
        if (!did) {
          const dup = await tx.deposit.findFirst({
            where: { studentId, campusId, remark: "旧系统钱包余额迁移" },
            select: { id: true },
          });
          if (dup) did = dup.id;
        }
        const dData: Prisma.DepositUncheckedCreateInput = {
          studentId, campusId, amount, status: 1, // 1=可用
          remark: "旧系统钱包余额迁移",
        };
        let deposit;
        if (did) deposit = await tx.deposit.update({ where: { id: did }, data: dData });
        else deposit = await tx.deposit.create({ data: dData });
        idmap.set("deposit", w.student_id, deposit.id);
        stats.deposit++;
        stats.depositAmount += amount;
      }

      // ---- 金额门禁：Payment.price 与 Order.payPrice 对齐（已支付单） ----
      if (createdPaymentIds.length) {
        const badPay = await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT COUNT(*)::int n FROM payments p JOIN orders o ON p."orderId"=o.id
           WHERE p.id = ANY($1::text[]) AND p.status=10 AND p.price <> o."payPrice"`,
          createdPaymentIds,
        );
        const n = Number(badPay[0].n);
        console.log(`   ${n === 0 ? "✅" : "⚠️"} 已支付 Payment.price == Order.payPrice: 违例 ${n}`);
        // 不硬阻塞：旧库个别脏单 price 可能与订单 payPrice 不符，仅告警
      }

      // ---- RLS 可见性门禁（payments 受 RLS；最后一步） ----
      if (createdPaymentIds.length) {
        await assertVisibleInTx(tx, orgId, async (t) => {
          const rows = await t.$queryRawUnsafe<{ n: number }[]>(
            `SELECT COUNT(*)::int n FROM payments WHERE id = ANY($1::text[])`, createdPaymentIds,
          );
          return [{ label: "本批 payments 在 HQ 上下文可见", actual: Number(rows[0].n), expected: createdPaymentIds.length }];
        });
      }
    });

    console.log(`\n统计:`);
    console.log(`  Payment ${stats.payment} | Deposit ${stats.deposit}（合计 ¥${(stats.depositAmount / 100).toFixed(2)}）`);
    console.log(`  渠道分布: ${JSON.stringify(stats.channelDist)}`);
    console.log(`  支付状态分布: ${JSON.stringify(stats.statusDist)}`);
    if (opts.apply) {
      idmap.save();
      console.log(`\n✅ 已写入 ${opts.target} 并保存 idmap（_idmap/${opts.phase}.${opts.target}.json）`);
    } else {
      console.log(`\n🟢 dry-run 完成：已回滚未落库。加 --apply 真正执行。`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error("❌ 迁移失败:", e.message); process.exit(1); });
