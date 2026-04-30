import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { updateHolidaySchema } from "@/schemas/holiday";
import { updateHoliday, deleteHoliday } from "@/services/holiday.service";
import { success, error } from "@/lib/api-response";

type Ctx = { params: Promise<{ id: string }> };

async function handlePut(request: NextRequest, _auth: AuthContext, ctx?: Ctx) {
  try {
    const { id } = await ctx!.params;
    const body = await request.json();
    const parsed = updateHolidaySchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const holiday = await updateHoliday(id, parsed.data);
    return success(holiday);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "更新失败", 500);
  }
}

async function handleDelete(_request: NextRequest, _auth: AuthContext, ctx?: Ctx) {
  try {
    const { id } = await ctx!.params;
    await deleteHoliday(id);
    return success({ deleted: true });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "删除失败", 500);
  }
}

export const PUT = withAuth(handlePut, { permission: "settings:write" });
export const DELETE = withAuth(handleDelete, { permission: "settings:write" });
