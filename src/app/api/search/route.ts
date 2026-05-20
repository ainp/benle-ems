import { NextRequest } from "next/server";
import { globalSearch } from "@/services/search.service";
import { success, forbidden, serverError } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { resolveCampusFilterMulti, CampusForbiddenError } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";

/** fire-and-forget 写 SearchAuditLog，不阻塞响应 */
function fireSearchAudit(input: {
  userId: string;
  role: string;
  q: string;
  hitCount: number;
  queryDurationMs: number;
  ip: string | null;
  userAgent: string | null;
}) {
  prisma.searchAuditLog.create({
    data: {
      userId: input.userId,
      role: input.role,
      q: input.q.slice(0, 200),
      hitCount: input.hitCount,
      queryDurationMs: input.queryDurationMs,
      ip: input.ip?.slice(0, 50) ?? null,
      userAgent: input.userAgent?.slice(0, 500) ?? null,
    },
  }).catch((e) => {
    console.error("[search-audit] write failed:", e);
  });
}

/**
 * GET /api/search?q=关键词&campusId=xxx
 *
 * 全局搜索 — 多校区并集 + 角色行级过滤
 * - 不传 campusId：使用 ctx.campusIds 全部并集
 * - 传 campusId：必须在 ctx.campusIds 内，否则 403
 * - super_admin：可不传（不过滤），或传任意 campusId
 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const q = sp.get("q") || "";

    if (!q.trim()) return success({ students: [], leads: [], orders: [], totalHits: 0 });

    let campusIds: string[];
    try {
      campusIds = resolveCampusFilterMulti(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return forbidden(e.message);
      throw e;
    }

    const startedAt = Date.now();
    const result = await globalSearch(q, {
      campusIds,
      roles: ctx.roles,
      userId: ctx.userId,
    });
    const queryDurationMs = Date.now() - startedAt;

    fireSearchAudit({
      userId: ctx.userId,
      role: ctx.roles[0] ?? "unknown",
      q,
      hitCount: result.totalHits,
      queryDurationMs,
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
        ?? request.headers.get("x-real-ip")
        ?? null,
      userAgent: request.headers.get("user-agent"),
    });

    return success(result);
  } catch (e) {
    console.error("[search] handleGet error:", e);
    return serverError(e, "搜索失败");
  }
}

export const GET = withAuth(handleGet);
