/**
 * BullMQ job：加盟商离场 30 天后自动停用其 UserOrganization 关联的所有用户账号
 *
 * 调度：每天 03:00（紧接月结 02:00 与异常告警 03:00 之后；轻量纯 UPDATE，无冲突）
 *
 * 业务规则（M4 D4 决策）：
 *   1. 扫所有 type=franchisee + status=0（已停用）的 Organization
 *   2. 若存在「最近一次 status 切到 0 的时间」≥ 30 天前 → 触发停用动作
 *      口径：用 `franchiseAgreement.terminatedAt` 最大值作为离场时间（更精准）；
 *           无任何已终止协议则 fallback 用 Organization.updatedAt
 *   3. 对该 Organization 的 UserOrganization 关联用户：
 *      - 把 User.status 从 1（启用）→ 0（停用）
 *      - 已停用的不动
 *   4. 写一条 hq_finance 站内通知，relatedId=deactivate:{orgId}:{YYYYMM} 月粒度去重
 *
 * 安全保护：
 *   - 不删除 UserOrganization 行（保留追溯）
 *   - 不动 super_admin 用户（即使误绑也不会停用平台超管）
 *   - dryRun 模式：仅计算不写库（cron 入口未暴露，单元/dev verify 用）
 *
 * 幂等：
 *   - 通知 (type, relatedId) 唯一；同月重复触发不会重复发通知
 *   - User.status update 已是 status=1 才动，幂等
 */

import { prisma } from "@/lib/prisma";
import { notifyHqFinance } from "@/lib/notifications/notify-hq-finance";
import type { JobInvocationContext } from "@/lib/jobs/catalog";

const DEACTIVATE_AFTER_DAYS = 30;
const MS_PER_DAY = 24 * 3600 * 1000;

interface DeactivatorResult {
  scanned: number;
  triggered: number;
  usersDeactivated: number;
  skipped: Array<{ orgId: string; orgCode: string; reason: string }>;
}

export async function runFranchiseAccountDeactivator(
  payload?: Record<string, unknown>,
  _ctx?: JobInvocationContext,
): Promise<void> {
  const dryRun = payload?.dryRun === true;
  const now = new Date();
  const cutoff = new Date(now.getTime() - DEACTIVATE_AFTER_DAYS * MS_PER_DAY);

  const stoppedOrgs = await prisma.organization.findMany({
    where: { type: "franchisee", status: 0, deletedAt: null },
    select: {
      id: true,
      code: true,
      name: true,
      updatedAt: true,
      agreements: {
        where: { terminatedAt: { not: null } },
        select: { terminatedAt: true },
        orderBy: { terminatedAt: "desc" },
        take: 1,
      },
    },
  });

  const result: DeactivatorResult = { scanned: stoppedOrgs.length, triggered: 0, usersDeactivated: 0, skipped: [] };

  for (const org of stoppedOrgs) {
    const offboardedAt = org.agreements[0]?.terminatedAt ?? org.updatedAt;
    if (offboardedAt > cutoff) {
      result.skipped.push({
        orgId: org.id,
        orgCode: org.code,
        reason: `离场未满 ${DEACTIVATE_AFTER_DAYS} 天 (offboardedAt=${offboardedAt.toISOString()})`,
      });
      continue;
    }

    const userRels = await prisma.userOrganization.findMany({
      where: {
        organizationId: org.id,
        user: {
          status: 1,
          // 排除 super_admin（即便误绑也不停用平台超管）
          userRoles: { none: { role: { code: "super_admin" } } },
        },
      },
      select: { userId: true },
    });

    const userIds = userRels.map((r) => r.userId);
    if (userIds.length === 0) {
      result.skipped.push({ orgId: org.id, orgCode: org.code, reason: "无需停用的活跃用户" });
      continue;
    }

    if (dryRun) {
      result.triggered++;
      result.usersDeactivated += userIds.length;
      continue;
    }

    const updated = await prisma.user.updateMany({
      where: { id: { in: userIds }, status: 1 },
      data: { status: 0, credentialVersion: { increment: 1 } }, // credentialVersion++ 立即踢下线
    });
    result.triggered++;
    result.usersDeactivated += updated.count;

    // 站内通知 — 月粒度幂等
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    await notifyHqFinance({
      type: "franchise_account_deactivated",
      title: `加盟商 ${org.name} 账号已停用`,
      body: {
        organizationId: org.id,
        organizationCode: org.code,
        organizationName: org.name,
        offboardedAt: offboardedAt.toISOString(),
        deactivatedUserCount: updated.count,
        triggerDate: now.toISOString(),
      },
      relatedType: "organization",
      relatedId: `deactivate:${org.id}:${ym}`,
    });
  }

  console.log(
    `[job:franchise-account-deactivator] dryRun=${dryRun} scanned=${result.scanned} triggered=${result.triggered} usersDeactivated=${result.usersDeactivated} skipped=${result.skipped.length}`,
  );
}
