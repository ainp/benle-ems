-- Phase 1: 订单取消审计 + Payment.status=30 语义修复
-- 1) 在 orders 表加 4 个取消审计字段（全部 nullable，老数据零回填）
-- 2) 新增 order_status_logs 审计表（append-only）
-- 3) Payment.status 注释新增 30=已关闭（仅注释变化，无 DDL）

-- ============ AlterTable: orders 加取消审计字段 ============
ALTER TABLE "orders"
  ADD COLUMN "cancelledAt"      TIMESTAMP(3),
  ADD COLUMN "cancelReasonCode" VARCHAR(50),
  ADD COLUMN "cancelReason"     TEXT,
  ADD COLUMN "cancelledById"    TEXT;

-- FK: orders.cancelledById -> users.id（RESTRICT 防止误删用户级联清空审计）
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_cancelledById_fkey"
  FOREIGN KEY ("cancelledById") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 索引：便于 Phase 2 撤销窗口 cron 扫描 + 取消报表查询
CREATE INDEX "orders_cancelledAt_idx" ON "orders"("cancelledAt");

-- ============ CreateTable: order_status_logs ============
CREATE TABLE "order_status_logs" (
    "id"         TEXT NOT NULL,
    "orderId"    TEXT NOT NULL,
    "fromStatus" INTEGER NOT NULL,
    "toStatus"   INTEGER NOT NULL,
    "reasonCode" VARCHAR(50),
    "reason"     TEXT,
    "operatorId" TEXT,
    "metadata"   JSONB,
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "order_status_logs_orderId_idx"  ON "order_status_logs"("orderId");
CREATE INDEX "order_status_logs_createdAt_idx" ON "order_status_logs"("createdAt");

-- FK: order_status_logs.orderId -> orders.id（RESTRICT 保证审计永远可追溯）
ALTER TABLE "order_status_logs"
  ADD CONSTRAINT "order_status_logs_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "orders"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- FK: order_status_logs.operatorId -> users.id（SET NULL 兼容用户离职后保留日志）
ALTER TABLE "order_status_logs"
  ADD CONSTRAINT "order_status_logs_operatorId_fkey"
  FOREIGN KEY ("operatorId") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
