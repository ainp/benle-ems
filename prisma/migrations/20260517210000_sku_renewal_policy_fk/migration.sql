-- ============================================================
-- 续费优惠从 Boolean 标记改为多档 FK 绑定
--
-- 1. 删除 CourseSku.isRenewalPlan（前置确认 prod 0 行；dev 0 行）
-- 2. 新增 CourseSku.renewalDiscountPolicyId（FK → DiscountPolicy.id）
-- 3. FK 行为：DELETE RESTRICT（业务层拦截：被引用的续费政策禁止删除）
-- ============================================================

-- 1. 前置守卫：isRenewalPlan=true 的 SKU 必须为 0
DO $$
DECLARE cnt INT;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='course_skus' AND column_name='isRenewalPlan') THEN
    SELECT COUNT(*) INTO cnt FROM course_skus WHERE "isRenewalPlan" = true;
    IF cnt > 0 THEN
      RAISE EXCEPTION '[ABORT] 还有 % 个 SKU 标记 isRenewalPlan=true，迁移前请清空（管理员手动取消勾选）或改用 FK', cnt;
    END IF;
  END IF;
END $$;

-- 2. 删 isRenewalPlan 列
ALTER TABLE "course_skus" DROP COLUMN IF EXISTS "isRenewalPlan";

-- 3. 加 renewalDiscountPolicyId 列 + FK + 索引
ALTER TABLE "course_skus"
  ADD COLUMN IF NOT EXISTS "renewalDiscountPolicyId" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'course_skus_renewalDiscountPolicyId_fkey'
  ) THEN
    ALTER TABLE "course_skus"
      ADD CONSTRAINT "course_skus_renewalDiscountPolicyId_fkey"
      FOREIGN KEY ("renewalDiscountPolicyId")
      REFERENCES "discount_policies"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "course_skus_renewalDiscountPolicyId_idx"
  ON "course_skus" ("renewalDiscountPolicyId");
