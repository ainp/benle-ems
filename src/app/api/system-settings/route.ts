import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { listSettings } from "@/lib/system-settings";

/** GET /api/system-settings?category=proxy — 列出配置（仅 super_admin） */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  if (!isSuperAdmin(ctx.roles)) {
    return error("FORBIDDEN", "仅超级管理员可查看系统配置", 403);
  }
  const category = request.nextUrl.searchParams.get("category") ?? undefined;
  const settings = await listSettings(category);
  return success(settings);
}

export const GET = withAuth(handleGet);
