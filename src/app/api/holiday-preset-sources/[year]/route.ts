import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/** GET /api/holiday-preset-sources/:year — 查看明细 */
async function handleGet(
  _req: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ year: string }> },
) {
  if (!isSuperAdmin(ctx.roles)) {
    return error("FORBIDDEN", "仅超级管理员可访问", 403);
  }
  const { year: yearStr } = await params;
  const year = parseInt(yearStr, 10);
  if (!year) return error("VALIDATION_ERROR", "年份无效");

  const row = await prisma.holidayPresetSource.findUnique({ where: { year } });
  if (!row) return error("NOT_FOUND", `${year} 年的预设数据不存在`, 404);

  return success({
    year: row.year,
    source: row.source,
    fetchedAt: row.fetchedAt,
    fetchedBy: row.fetchedBy,
    items: row.data,
  });
}

/** DELETE /api/holiday-preset-sources/:year — 删除某年预设源 */
async function handleDelete(
  _req: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ year: string }> },
) {
  if (!isSuperAdmin(ctx.roles)) {
    return error("FORBIDDEN", "仅超级管理员可访问", 403);
  }
  const { year: yearStr } = await params;
  const year = parseInt(yearStr, 10);
  if (!year) return error("VALIDATION_ERROR", "年份无效");

  await prisma.holidayPresetSource.deleteMany({ where: { year } });
  return success({ year });
}

export const GET = withAuth(handleGet);
export const DELETE = withAuth(handleDelete);
