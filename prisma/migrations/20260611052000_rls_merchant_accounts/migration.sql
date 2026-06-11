-- P1 支付多商户化：merchant_accounts 纳入 M2.6 deny-by-default RLS
-- （plan_payment_multi_merchant.md §10 步骤2；对齐 20260527120000_rls_deny_by_default 终态）
--
-- 两段式 deny-by-default policy（与现有 12 张 org 隔离表完全一致）：
--   ② "organizationId" = app.current_org_id      → 有 org 上下文的请求只见本 org
--   ③ app.bypass_rls IS NOT DISTINCT FROM 'true'  → cron/super_admin/hq bypass 全量
-- 未注入上下文的连接 = 0 行 deny（加盟商绝不能看到/盗用别 org 的收款账户）。
--
-- ⚠️ organizationId nullable（跟随 Payment.organizationId 项目惯例）：
--   业务层（收款账户创建 service）强制填 = campus.organizationId 且校验 campus 已挂 org；
--   万一出现 NULL 行，deny 下该账户对所有 org 上下文不可见（fail-safe 黑洞，不泄露），
--   下单选不到账户会立即暴露。监控复用 monitor-organization-null / rls-shadow-audit。
--
-- ENABLE + FORCE：prisma 经 ems_app 连接；FORCE 确保 owner(ems/ems_prod) 也受 policy 约束。

ALTER TABLE "merchant_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "merchant_accounts" FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON "merchant_accounts" FOR ALL
  USING ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true')
  WITH CHECK ("organizationId" = current_setting('app.current_org_id', true) OR current_setting('app.bypass_rls', true) IS NOT DISTINCT FROM 'true');
