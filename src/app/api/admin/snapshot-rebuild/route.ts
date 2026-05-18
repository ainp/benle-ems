/**
 * 报表 snapshot 手动回填（W2.6 + 未来运维）。
 *
 * POST /api/admin/snapshot-rebuild?date=YYYY-MM-DD
 * 仅 super_admin 可调；若 date 缺省则回填昨日。
 * 同日已存在 sentinel 不会被自动跳过（force=true 时强制覆盖）。
 */

import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { rebuildFinanceSnapshots, REPORT_METRIC_PREFIX } from "@/lib/cron/report-snapshot";

async function handlePost(request: NextRequest, ctx: AuthContext) {
  if (!ctx.isSuperAdmin) {
    return NextResponse.json({ success: false, error: "FORBIDDEN", message: "仅 super_admin" }, { status: 403 });
  }
  try {
    const sp = request.nextUrl.searchParams;
    const dateStr = sp.get("date");
    const force = sp.get("force") === "true";

    const date = dateStr ? new Date(dateStr) : new Date(Date.now() - 24 * 3600 * 1000);
    if (Number.isNaN(date.getTime())) return error("BAD_REQUEST", "date 非法", 400);
    date.setUTCHours(0, 0, 0, 0);

    if (force) {
      await prisma.metricsDaily.deleteMany({
        where: { metric: { startsWith: REPORT_METRIC_PREFIX }, date },
      });
    }

    await rebuildFinanceSnapshots(date);

    const count = await prisma.metricsDaily.count({
      where: { metric: { startsWith: REPORT_METRIC_PREFIX }, date },
    });

    return success({ date: date.toISOString().slice(0, 10), metricsWritten: count, force });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "回填失败", 500);
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
