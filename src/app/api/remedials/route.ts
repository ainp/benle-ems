import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createRemedialSchema, remedialQuerySchema } from "@/schemas/class";
import { createRemedial, listRemedials } from "@/services/remedial.service";
import { sendRemedialNotification } from "@/services/wechat-notification.service";
import { success, error } from "@/lib/api-response";

/** GET /api/remedials — 补课列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const parsed = remedialQuerySchema.safeParse({
      page: sp.get("page") || "1",
      pageSize: sp.get("pageSize") || "20",
      campusId: sp.get("campusId") || undefined,
      classId: sp.get("classId") || undefined,
      scheduleId: sp.get("scheduleId") || undefined,
      studentId: sp.get("studentId") || undefined,
      status: sp.get("status") ?? undefined,
      keyword: sp.get("keyword") || undefined,
      remedialType: sp.get("remedialType") ?? undefined,
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const { data, total } = await listRemedials(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(data, { total, page: parsed.data.page, pageSize: parsed.data.pageSize });
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/remedials — 创建补课安排 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createRemedialSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await createRemedial(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    // 异步发送家长补课通知（不阻塞响应）
    void sendRemedialNotification(result.id);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建补课失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const POST = withAuth(handlePost, { permission: "classes:write" });
