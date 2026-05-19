import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

/**
 * POST /api/admin/backfill-weekly-pdf-link
 * 一次性数据迁移：把历史「经营周报」站内消息 body.link 从 `/reports/exec/weekly-pdf?...`
 * 修正为正确的 API 路径 `/api/reports/exec/weekly-pdf?...`。
 *
 * 背景：早期 cron 写入的 link 漏了 `/api` 前缀，导致点击 404。
 */
async function handlePost(_req: NextRequest, _ctx: AuthContext) {
  try {
    const candidates = await prisma.notification.findMany({
      where: { type: "weekly_report_ready" },
      select: { id: true, body: true },
    });

    const updated: Array<{ id: string; oldLink: string; newLink: string }> = [];

    for (const n of candidates) {
      if (!n.body || typeof n.body !== "object" || Array.isArray(n.body)) continue;
      const body = n.body as Record<string, unknown>;
      const oldLink = body.link;
      if (typeof oldLink !== "string") continue;
      if (oldLink.startsWith("/api/")) continue;
      if (!oldLink.startsWith("/reports/exec/weekly-pdf")) continue;
      const newLink = `/api${oldLink}`;
      await prisma.notification.update({
        where: { id: n.id },
        data: { body: { ...body, link: newLink } },
      });
      updated.push({ id: n.id, oldLink, newLink });
    }

    return success({
      scanned: candidates.length,
      updated: updated.length,
      samples: updated.slice(0, 5),
    });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "迁移失败", 500);
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
