-- 彻底消除 schema↔DB 3-way 漂移：4 外键 ON DELETE RESTRICT → SET NULL + refundPrice DROP DEFAULT
-- schema 这 4 个 relation 都是 optional（Foo?）+ 无显式 onDelete → Prisma 隐式默认就是 SetNull
-- DB 现状是早期 migration 写的 RESTRICT，与 schema 设计意图不一致
--
-- ⚠️ 风险评估（已与用户确认，按 schema 走 SET NULL）：
--   - orders.cancelledById: deleteUser 时取消人变 NULL（事件历史在 cancelledAt + cancelReason），合理
--   - wechat_notifications.userId: 通知历史日志性质，user 删除时清身份合理
--   - payments.orderId: 项目无 prisma.order.delete 调用（order 都是软删 deletedAt），实际不会触发
--   - refunds.paymentId: tx.payment.delete 仅删未到账 payment（无 refund 引用），实际不会触发
--   - refunds.refundPrice: service 永远显式传值，DROP DEFAULT 无业务影响

-- ============================================================================
-- 4 个外键：DROP RESTRICT → ADD SET NULL（DROP/ADD 必须配对，PG 不支持直接修改 ON DELETE）
-- ============================================================================
ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_cancelledById_fkey";
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_cancelledById_fkey"
  FOREIGN KEY ("cancelledById") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_orderId_fkey";
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "orders"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "refunds" DROP CONSTRAINT IF EXISTS "refunds_paymentId_fkey";
ALTER TABLE "refunds"
  ADD CONSTRAINT "refunds_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "payments"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "wechat_notifications" DROP CONSTRAINT IF EXISTS "wechat_notifications_userId_fkey";
ALTER TABLE "wechat_notifications"
  ADD CONSTRAINT "wechat_notifications_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================
-- refunds.refundPrice DROP DEFAULT（schema 是 Int 无 @default，DB 历史写了 0）
-- ============================================================================
ALTER TABLE "refunds" ALTER COLUMN "refundPrice" DROP DEFAULT;
