-- 引入 Order.status=5（已支付待对账）状态
--
-- 背景：
--   三种支付方式（offline/微信/支付宝）都有 T+1 结算延迟。
--   旧设计 offline 凭证待审核时 Order.status=0（"待支付"），与"客户实际已扣款"语义不符。
--   新模型：客户已付款（凭证已上传 / 微信回调 / 支付宝回调）→ Order.status=5
--          财务对账通过 → Order.status=10
--
-- 本迁移仅做历史数据修正：
--   将"Order.status=0 + Payment.payMethod=offline + Payment.status=0 + Payment.reviewStatus=1"
--   的订单整批迁移到 Order.status=5。
--
-- 微信/支付宝历史订单不动（生产数据库目前完全没有微信/支付宝订单；
-- 即便有，也是已经在 status=10 的旧数据，按"已对账"处理）。
--
-- 影响范围（dry-run 2026-05-06）：
--   dev: 50 单（印象城 33 / 斗门 17）
--   prod: 4 单（斗门）
--
-- 幂等性：再次运行因 status=0 条件不再匹配，受影响行数为 0。

UPDATE "orders"
SET status = 5
WHERE status = 0
  AND id IN (
    SELECT "orderId" FROM "payments"
    WHERE "payMethod" = 'offline'
      AND status = 0
      AND "reviewStatus" = 1
      AND "orderId" IS NOT NULL
  );
