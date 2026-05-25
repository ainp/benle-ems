import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { importHolidaysSchema } from "@/schemas/holiday";
import { importPresetHolidays } from "@/services/holiday.service";
import { success, error } from "@/lib/api-response";

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = importHolidaysSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await importPresetHolidays(
      parsed.data.year,
      { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
      parsed.data.campusId,
      parsed.data.items,
    );
    return success(result);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "导入失败", 500);
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
