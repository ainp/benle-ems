import { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { isSuperAdmin } from "@/lib/permissions";
import {
  getRotationEnabledMapByCampus,
  updateRotationEnabledByCampus,
} from "@/services/system-config.service";
import { success, error } from "@/lib/api-response";

/**
 * 收款账户轮换人工开关（P2-A）API。
 *
 * 开关维度 = 集团（Organization）+ 渠道；入参用 campusId，后端推导其 org。
 * GET：按校区读 { wechat, alipay } 当前开关（settings:read 即可看）。
 * PATCH：仅 super_admin 可写（资金敏感：关闭会改变收款落账法人路径）。
 */

const updateSchema = z.object({
  campusId: z.string().min(1, "缺少 campusId"),
  channel: z.enum(["wechat", "alipay"]),
  enabled: z.boolean(),
});

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const campusId = request.nextUrl.searchParams.get("campusId");
    if (!campusId) return error("VALIDATION_ERROR", "缺少 campusId 参数", 400);
    const map = await getRotationEnabledMapByCampus(campusId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!map) return error("VALIDATION_ERROR", "该校区未归属任何集团（Organization）", 400);
    return success(map);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "读取轮换开关失败", 500);
  }
}

async function handlePatch(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅超级管理员可修改收款账户轮换开关", 403);
    }
    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message, 400);
    const { campusId, channel, enabled } = parsed.data;
    const result = await updateRotationEnabledByCampus(campusId, channel, enabled, {
      userId: ctx.userId,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success(result);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "更新轮换开关失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "settings:read" });
export const PATCH = withAuth(handlePatch, { permission: "settings:write" });
