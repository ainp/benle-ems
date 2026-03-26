-- 优惠政策改造：删除 code 字段，stackable 改为 needApproval

-- 1. 添加 needApproval 列（默认 true，即需要审批）
ALTER TABLE "discount_policies" ADD COLUMN "needApproval" BOOLEAN NOT NULL DEFAULT true;

-- 2. 从 stackable 迁移数据：stackable 当前全部为 true，不影响
-- 将"校区续费优惠"(campus_discount) 设为不需审批
UPDATE "discount_policies" SET "needApproval" = false WHERE "code" = 'campus_discount';

-- 3. 删除 stackable 列
ALTER TABLE "discount_policies" DROP COLUMN "stackable";

-- 4. 删除 code 唯一索引和列
ALTER TABLE "discount_policies" DROP CONSTRAINT IF EXISTS "discount_policies_code_key";
ALTER TABLE "discount_policies" DROP COLUMN "code";
