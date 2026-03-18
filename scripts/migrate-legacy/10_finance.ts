/**
 * 10_finance - 财务审计数据迁移
 * 依赖: 01_system, 05_orders, 06_payments
 * 迁移: SupervisePay, ReconciliationRecord
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, fenDirect,
} from "./utils";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 监管支付 (supervise_pay → SupervisePay) =====
  console.log("\n===== 迁移监管支付 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM supervise_pay WHERE tenant_id = 1 ORDER BY id ASC",
    label: "监管支付",
    processor: async (rows: any[]) => {
      for (const s of rows) {
        const order = await prisma.order.findFirst({ where: {} }); // TODO
        const campus = await prisma.campus.findFirst({ where: {} });
        if (!order) continue;
        try {
          await prisma.supervisePay.create({
            data: {
              orderId: order.id,
              campusId: campus?.id,
              orderNo: s.order_no || "",
              paymentNo: s.payment_no || null,
              payPrice: fenDirect(s.pay_price),
              platformName: s.platform_name || null,
              platformOrderNo: s.platform_order_no || null,
              checkStatus: s.check_status ?? 1,
              checkTime: msToDate(s.check_time),
              sellerName: s.seller_name || null,
              remark: s.remark || null,
              createdAt: msToDate(s.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 2. 对账记录 (reconciliation_record → ReconciliationRecord) =====
  console.log("\n===== 迁移对账记录 =====");
  await batchProcess({
    pool,
    query: "SELECT * FROM reconciliation_record WHERE tenant_id = 1 ORDER BY id ASC",
    label: "对账",
    processor: async (rows: any[]) => {
      for (const r of rows) {
        const campus = await prisma.campus.findFirst({ where: {} }); // TODO
        try {
          await prisma.reconciliationRecord.create({
            data: {
              campusId: campus?.id,
              reconcileDate: msToDate(r.reconcile_date) ?? new Date(),
              totalAmount: fenDirect(r.total_amount),
              totalCount: r.total_count ?? 0,
              matchedCount: r.matched_count ?? 0,
              mismatchCount: r.mismatch_count ?? 0,
              status: r.status ?? 0,
              remark: r.remark || null,
              createdAt: msToDate(r.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  await pool.end();
  console.log("\n✅ 10_finance 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
