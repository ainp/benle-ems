-- ============================================================
-- 招新/续费优惠 SKU 化重构 v3（lessons #161 续费阶梯下线 + 续费 SKU 上线）
--
-- 1. CourseSku 加 isRenewalPlan 字段（与 isAnnualPlan 平行，不互斥）
-- 2. 删除 DiscountPolicyTier 表（type=3 续费阶梯下线，type=3 改为与 type=1 等价的单值减免）
-- 3. DiscountPolicy.scope 扩义：1=仅招新优惠 SKU / 2=仅续费优惠 SKU（注释级，不改字段）
--
-- 前置守卫：discount_policy_tiers 必须 0 行才允许 DROP（Prod 已确认 0 行 / 0 条 type=3 政策）
-- 兼容性：原 isAnnualPlan 不动；type=3 历史政策（Prod=0 条）若存在会自动按 value/valueB 计算
-- ============================================================

-- 1. 前置守卫：tier 表必须为空
DO $$
DECLARE cnt INT;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'discount_policy_tiers') THEN
    SELECT COUNT(*) INTO cnt FROM discount_policy_tiers;
    IF cnt > 0 THEN
      RAISE EXCEPTION '[ABORT] discount_policy_tiers 还有 % 条记录，迁移前请清空或归档', cnt;
    END IF;
  END IF;
END $$;

-- 2. 删除 DiscountPolicyTier 表（含外键级联）
DROP TABLE IF EXISTS "discount_policy_tiers" CASCADE;

-- 3. CourseSku 加 isRenewalPlan 字段
ALTER TABLE "course_skus"
  ADD COLUMN IF NOT EXISTS "isRenewalPlan" BOOLEAN NOT NULL DEFAULT false;
