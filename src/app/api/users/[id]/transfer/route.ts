import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { executeTransfer, normalizePlan, type TransferPlan } from "@/services/user-transfer.service";
import { sendUserTransferNotification } from "@/services/wechat-notification.service";
import { DEPENDENCY_LABELS } from "@/services/user-dependencies.service";

/**
 * POST /api/users/[id]/transfer
 * 转岗向导 Step 3：执行转移 + 停用原用户
 *
 * Body: { mode: "single" | "per_type" | "disable_only", toUserId?, perType? }
 */
async function handlePost(
  request: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!id) return error("VALIDATION_ERROR", "缺少用户 ID");
  if (id === ctx.userId) return error("FORBIDDEN", "不能停用自己的账号", 403);

  const rawBody = (await request.json()) as TransferPlan;
  if (!rawBody.action || !["reassign", "offboard"].includes(rawBody.action)) {
    return error("VALIDATION_ERROR", "action 必须是 reassign 或 offboard");
  }
  if (!rawBody.mode || !["single", "per_type", "disable_only"].includes(rawBody.mode)) {
    return error("VALIDATION_ERROR", "mode 必须是 single / per_type / disable_only");
  }

  // 必须先归一化（trim 空白接收人 ID）再做权限校验：否则带空格的 ID 让下方 campus_admin
  // 校区边界校验空跑放行，而 executeTransfer 再 trim 出真实用户 → 越权（Codex stop-time review）。
  const body = normalizePlan(rawBody);

  // campus_admin 权限校验：目标用户必须在管辖校区内 + 接收人也必须在管辖校区内
  if (!isSuperAdmin(ctx.roles)) {
    const target = await prisma.user.findUnique({
      where: { id },
      include: { userCampuses: { select: { campusId: true } } },
    });
    if (!target) return error("NOT_FOUND", "用户不存在", 404);
    const targetCampusIds = target.userCampuses.map((uc) => uc.campusId);
    const overlap = targetCampusIds.every((cId) => ctx.campusIds.includes(cId));
    if (!overlap || targetCampusIds.length === 0) {
      return forbidden("只能停用自己管辖校区的用户");
    }

    // 接收人也必须在管辖校区内
    const successorIds = new Set<string>();
    if (body.toUserId) successorIds.add(body.toUserId);
    if (body.perType) {
      for (const v of Object.values(body.perType)) {
        if (v) successorIds.add(v);
      }
    }
    if (successorIds.size > 0) {
      const successors = await prisma.user.findMany({
        where: { id: { in: [...successorIds] } },
        include: { userCampuses: { select: { campusId: true } } },
      });
      for (const s of successors) {
        const sCampusIds = s.userCampuses.map((uc) => uc.campusId);
        const ok = sCampusIds.some((cId) => ctx.campusIds.includes(cId));
        if (!ok) return forbidden(`接收人 ${s.id} 不在你管辖的校区内`);
      }
    }
  }

  try {
    // M2.6 阶段 3：离职转岗扫全 org 责任人（lead/order/schedule 等 RLS 表）并跨 org updateMany，
    // 入口显式 runWithRlsBypass（flag-off no-op）；service 内交互事务已收敛到 runScopedTx。
    // 注意：上方 campus_admin 管辖校验仍跑在请求级 scoped 上下文，仅本调用切 bypass。
    const result = await runWithRlsBypass(() => executeTransfer(id, body, ctx.userId));

    // 异步通知接收人（不阻塞响应）
    if (result.totalAffected > 0) {
      const fromUser = await prisma.user.findUnique({ where: { id }, select: { nickname: true } });
      const fromNick = fromUser?.nickname ?? id;
      // 按接收人聚合 → 每人一条通知（汇总该人接收的所有业务）
      const perRecipient = new Map<string, { items: string[]; total: number }>();
      for (const [k, d] of Object.entries(result.details)) {
        if (!d) continue;
        const label = DEPENDENCY_LABELS[k as keyof typeof DEPENDENCY_LABELS] ?? k;
        const slot = perRecipient.get(d.toUserId) ?? { items: [], total: 0 };
        slot.items.push(`${label}（${d.count}）`);
        slot.total += d.count;
        perRecipient.set(d.toUserId, slot);
      }
      for (const [toId, agg] of perRecipient) {
        // 不 await：失败也不影响主流程
        sendUserTransferNotification(toId, fromNick, agg.items.join("、"), agg.total).catch(() => {});
      }
    }

    return success(result);
  } catch (e) {
    // prisma/DB 错误用 serverError 收口（脱敏 + console.error 留痕，lessons #139），
    // 不把 SQL 约束名等细节直接吐给前端 toast；业务校验错误（validatePlan 抛的 Error）照常 422 回显。
    if (
      e instanceof Prisma.PrismaClientKnownRequestError ||
      e instanceof Prisma.PrismaClientUnknownRequestError ||
      e instanceof Prisma.PrismaClientRustPanicError ||
      e instanceof Prisma.PrismaClientInitializationError ||
      e instanceof Prisma.PrismaClientValidationError
    ) {
      return serverError(e);
    }
    const message = e instanceof Error ? e.message : "转岗执行失败";
    return error("TRANSFER_FAILED", message, 422);
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
