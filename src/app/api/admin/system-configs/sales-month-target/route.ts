import { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { isSuperAdmin } from "@/lib/permissions";
import {
  getSalesMonthTargetCents,
  updateSalesMonthTarget,
} from "@/services/system-config.service";
import { success, error } from "@/lib/api-response";

/**
 * 销售月目标 SystemConfig 管理 API。
 *
 * GET：返回当前默认月目标（分）+ 可选 userId 个人覆盖
 * PATCH：仅 super_admin 可写，支持 default 或 user 维度
 */

const updateSchema = z.object({
  scope: z.enum(["default", "user"]),
  userId: z.string().optional(), // scope=user 时必填
  cents: z.number().int().min(0).max(1_000_000_00), // 上限 1 千万元防误输
});

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const userId = request.nextUrl.searchParams.get("userId") || undefined;
    const cents = await getSalesMonthTargetCents(userId);
    return success({ userId: userId ?? null, cents, yuan: Math.round(cents / 100) });
  } catch (e) {
    const message = e instanceof Error ? e.message : "读取月目标失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePatch(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅 super_admin 可修改销售月目标", 403);
    }
    const body = await request.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    if (parsed.data.scope === "user" && !parsed.data.userId) {
      return error("VALIDATION_ERROR", "scope=user 时必须提供 userId");
    }

    const scope = parsed.data.scope === "default"
      ? { kind: "default" as const }
      : { kind: "user" as const, userId: parsed.data.userId! };

    const result = await updateSalesMonthTarget(scope, parsed.data.cents, { userId: ctx.userId });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新月目标失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet);
export const PATCH = withAuth(handlePatch);
