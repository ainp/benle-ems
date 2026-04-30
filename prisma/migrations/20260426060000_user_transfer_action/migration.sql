-- 区分"转岗"与"离职"两种用户变更：
-- reassign = 仅业务转移，用户继续启用（保留登录、保留微信绑定）
-- offboard = 离职，停用 + 解绑微信 + 软删除
-- 旧的转岗日志全部视为 offboard（默认值）

ALTER TABLE "user_transfers" ADD COLUMN "action" VARCHAR(20) NOT NULL DEFAULT 'offboard';
