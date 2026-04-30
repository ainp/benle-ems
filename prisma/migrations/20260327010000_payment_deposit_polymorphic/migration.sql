-- Payment 模型多态化：支持订单支付和定金支付
-- bizType: "order"=订单支付, "deposit"=定金支付

-- 1. 新增 bizType 字段（默认 "order"，兼容现有数据）
ALTER TABLE "payments" ADD COLUMN "bizType" VARCHAR(20) NOT NULL DEFAULT 'order';

-- 2. 新增 depositId 字段（定金支付时关联 deposit）
ALTER TABLE "payments" ADD COLUMN "depositId" TEXT;

-- 3. orderId 改为可空（定金支付时 orderId 为 null）
ALTER TABLE "payments" ALTER COLUMN "orderId" DROP NOT NULL;

-- 4. depositId 唯一约束（一个定金最多一条支付记录）
CREATE UNIQUE INDEX "payments_depositId_key" ON "payments"("depositId");

-- 5. bizType 索引
CREATE INDEX "payments_bizType_idx" ON "payments"("bizType");

-- 6. 外键约束
ALTER TABLE "payments" ADD CONSTRAINT "payments_depositId_fkey" FOREIGN KEY ("depositId") REFERENCES "deposits"("id") ON DELETE SET NULL ON UPDATE CASCADE;
