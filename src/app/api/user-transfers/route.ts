import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { paginated, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/**
 * GET /api/user-transfers
 * 转岗 / 离职审计列表
 *
 * 权限：super_admin 看全量；campus_admin 仅看自己作为操作人 + 涉及自己管辖校区的记录
 * 查询参数：page / pageSize / fromUserId / action（reassign|offboard）
 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const page = parseInt(sp.get("page") || "1", 10);
    const pageSize = Math.min(parseInt(sp.get("pageSize") || "20", 10), 100);
    const fromUserId = sp.get("fromUserId") || undefined;
    const action = sp.get("action") || undefined;

    const where: Record<string, unknown> = {};
    if (fromUserId) where.fromUserId = fromUserId;
    if (action && (action === "reassign" || action === "offboard")) where.action = action;

    if (!isSuperAdmin(ctx.roles)) {
      // campus_admin：limit 到自己操作的记录 + 涉及自己管辖校区的离职者
      where.OR = [
        { operatorId: ctx.userId },
        {
          fromUser: {
            userCampuses: { some: { campusId: { in: ctx.campusIds } } },
          },
        },
      ];
    }

    const [data, total] = await Promise.all([
      prisma.userTransfer.findMany({
        where,
        include: {
          fromUser: { select: { id: true, nickname: true, username: true, status: true } },
          operator: { select: { id: true, nickname: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.userTransfer.count({ where }),
    ]);

    return paginated(data, total, page, pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "settings:read" });
