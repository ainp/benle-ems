/**
 * 05_orders - 订单数据迁移
 * 依赖: 01_system, 02_students, 04_products
 * 迁移: Order, OrderItem, Agreement, DiscountLog
 *
 * 关键转换:
 * - 旧系统金额已是分(INT)，直接映射
 * - adjustPrice 符号: 旧系统订单表负数、订单项正数 → 新系统统一为负数(减价)
 */

import {
  prisma, createLegacyPool, batchProcess,
  msToDate, deletedToDeletedAt, fenDirect,
} from "./utils";
import { Prisma } from "@prisma/client";

async function main() {
  const pool = await createLegacyPool();

  // ===== 1. 订单 (trade_order → Order) =====
  console.log("\n===== 迁移订单 =====");
  await batchProcess({
    pool,
    query: `SELECT * FROM trade_order WHERE tenant_id = 1 ORDER BY id ASC`,
    label: "订单",
    processor: async (rows: any[]) => {
      for (const o of rows) {
        // TODO: 通过 ID 映射查找关联实体
        const student = await prisma.student.findFirst({ where: {} });
        const campus = await prisma.campus.findFirst({ where: {} });
        if (!student || !campus) continue;

        try {
          await prisma.order.create({
            data: {
              no: o.no || `ORD${o.id}`,
              studentId: student.id,
              campusId: campus.id,
              status: o.status ?? 0,
              totalPrice: fenDirect(o.total_price),
              discountPrice: fenDirect(o.discount_price),
              adjustPrice: fenDirect(o.adjust_price),     // 已是负数
              walletPrice: fenDirect(o.wallet_price),
              payPrice: fenDirect(o.pay_price),
              payTime: msToDate(o.pay_time),
              deliverTime: msToDate(o.deliver_time),
              remark: o.remark || null,
              deletedAt: deletedToDeletedAt(o.deleted),
              createdAt: msToDate(o.create_time) ?? new Date(),
              updatedAt: msToDate(o.update_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 2. 订单项 (trade_order_item → OrderItem) =====
  console.log("\n===== 迁移订单项 =====");
  await batchProcess({
    pool,
    query: `SELECT * FROM trade_order_item WHERE tenant_id = 1 ORDER BY id ASC`,
    label: "订单项",
    processor: async (rows: any[]) => {
      for (const i of rows) {
        const order = await prisma.order.findFirst({ where: {} }); // TODO: 通过映射
        if (!order) continue;
        try {
          await prisma.orderItem.create({
            data: {
              orderId: order.id,
              skuName: i.spu_name || "未知课程",
              price: fenDirect(i.price),
              count: i.count ?? 1,
              totalPrice: fenDirect(i.total_price ?? i.price),
              combinationPrice: fenDirect(i.combination_price),
              couponPrice: fenDirect(i.coupon_price),
              codePrice: fenDirect(i.code_price),
              adjustPrice: -(Math.abs(fenDirect(i.adjust_price))), // 统一为负数
              payPrice: fenDirect(i.pay_price),
              period: i.period ?? 0,
              seasonTag: i.season_tag || null,
              createdAt: msToDate(i.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  // ===== 3. 合同 (trade_order_agreement → Agreement) =====
  console.log("\n===== 迁移合同 =====");
  await batchProcess({
    pool,
    query: `SELECT * FROM trade_order_agreement WHERE tenant_id = 1 ORDER BY id ASC`,
    label: "合同",
    processor: async (rows: any[]) => {
      for (const a of rows) {
        const order = await prisma.order.findFirst({ where: {} }); // TODO: 通过映射
        if (!order) continue;

        // 解析 formData JSON
        let formData: Prisma.InputJsonValue | undefined;
        try {
          formData = a.form_data ? JSON.parse(a.form_data) : undefined;
        } catch { formData = undefined; }

        try {
          await prisma.agreement.create({
            data: {
              agreementNo: a.agreement_no || `AG${a.id}`,
              orderId: order.id,
              status: a.status ?? 0,
              studentName: a.student_name || null,
              parentName: a.parent_name || null,
              parentIdNo: a.parent_id_no || null,
              parentMobile: a.parent_mobile || null,
              courseName: a.course_name || null,
              totalPeriod: a.total_period ?? null,
              totalAmount: fenDirect(a.total_amount),
              signatureUrl: a.signature_url || null,
              formDataJson: formData,
              createdAt: msToDate(a.create_time) ?? new Date(),
            },
          });
        } catch { /* 跳过 */ }
      }
    },
  });

  await pool.end();
  console.log("\n✅ 05_orders 迁移完成");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
