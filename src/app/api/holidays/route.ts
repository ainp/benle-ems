import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createHolidaySchema } from "@/schemas/holiday";
import { queryHolidays, createHoliday } from "@/services/holiday.service";
import { success, error } from "@/lib/api-response";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const year = sp.get("year") ? Number(sp.get("year")) : undefined;
    const campusId = sp.get("campusId") || undefined;
    const data = await queryHolidays({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, { year, campusId });
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询失败", 500);
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createHolidaySchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const holiday = await createHoliday(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(holiday);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "创建失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "settings:read" });
export const POST = withAuth(handlePost, { permission: "settings:write" });
