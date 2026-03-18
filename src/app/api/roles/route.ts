import { NextRequest } from "next/server";
import { queryRoles } from "@/services/settings.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

async function handleGet(_request: NextRequest, _ctx: AuthContext) {
  try {
    const roles = await queryRoles();
    return success(roles);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "settings:read" });
