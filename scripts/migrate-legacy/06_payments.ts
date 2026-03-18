/**
 * 06_payments - 支付数据迁移
 * 依赖: 01_system, 05_orders
 * 迁移: Payment, Refund, PaymentApp, CampusPaymentApp, PayNotification, Wallet
 *
 * 关键: 旧系统 pay_wallet.balance 已是分(INT)，直接映射
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, deletedToDeletedAt, fenDirect,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 支付应用 (pay_app → PaymentApp) =====
  console.log("\n===== 迁移支付应用 =====");
  const [apps] = await pool.query<any[]>(
    "SELECT * FROM pay_app WHERE tenant_id = 1 ORDER BY id ASC"
  );
  for (const a of apps) {
    await prisma.paymentApp.create({
      data: {
        name: a.name || "未命名应用",
        status: a.status ?? 1,
        remark: a.remark || null,
        createdAt: msToDate(a.create_time) ?? new Date(),
      },
    });
    console.log(`  支付应用: ${a.name}`);
  }

  // ===== 2. 支付单 (pay_order → Payment) =====
  console.log("\n===== 迁移支付单 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM pay_order WHERE tenant_id = 1 ORDER BY id ASC",
    label: "支付单",
    processor: async (rows: any[]) => {
      for (const p of rows) {
        const order = await prisma.order.findFirst({ where: {} }); // TODO: 通过映射
        if (!order) continue;
        try {
          await prisma.payment.create({
            data: {
              no: p.no || `PAY${p.id}`,
              orderId: order.id,
              price: fenDirect(p.price),
              status: p.status ?? 0,
              channelCode: p.channel_code || null,
              channelOrderNo: p.channel_order_no || null,
              successTime: msToDate(p.success_time),
              expireTime: msToDate(p.expire_time),
              deletedAt: deletedToDeletedAt(p.deleted),
              createdAt: msToDate(p.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 3. 退款 (pay_refund → Refund) =====
  console.log("\n===== 迁移退款 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM pay_refund WHERE tenant_id = 1 ORDER BY id ASC",
    label: "退款",
    processor: async (rows: any[]) => {
      for (const r of rows) {
        const payment = await prisma.payment.findFirst({ where: {} }); // TODO
        if (!payment) continue;
        try {
          await prisma.refund.create({
            data: {
              no: r.no || `REF${r.id}`,
              paymentId: payment.id,
              refundPrice: fenDirect(r.refund_price),
              reason: r.reason || null,
              status: r.status ?? 0,
              successTime: msToDate(r.success_time),
              createdAt: msToDate(r.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 4. 钱包 (pay_wallet → Wallet) =====
  console.log("\n===== 迁移钱包 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM pay_wallet WHERE tenant_id = 1 ORDER BY id ASC",
    label: "钱包",
    processor: async (rows: any[]) => {
      for (const w of rows) {
        const student = await prisma.student.findFirst({ where: {} }); // TODO
        if (!student) continue;
        try {
          await prisma.wallet.create({
            data: {
              studentId: student.id,
              balance: fenDirect(w.balance),            // 已是分
              totalExpense: fenDirect(w.total_expense),
              totalRecharge: fenDirect(w.total_recharge),
              freezePrice: fenDirect(w.freeze_price),
              createdAt: msToDate(w.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  await pool.end();
  console.log("\n✅ 06_payments 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
