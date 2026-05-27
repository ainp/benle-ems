import { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { isSuperAdmin } from "@/lib/permissions";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { readRenewThresholds, updateRenewThresholds } from "@/services/system-config.service";
import { success, error } from "@/lib/api-response";

const updateSchema = z.object({
  rollingThreshold: z.number().int().min(0).max(100000),
  seasonalThreshold: z.number().int().min(0).max(100000),
});

async function handleGet(_request: NextRequest, _ctx: AuthContext) {
  try {
    const data = await readRenewThresholds();
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "读取续费门槛失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePatch(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅 super_admin 可修改续费门槛", 403);
    }
    const body = await request.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    // M2.6 阶段 3：全局续费门槛写入（system_configs 非单 org），入口显式 bypass。
    const data = await runWithRlsBypass(() => updateRenewThresholds(parsed.data, { userId: ctx.userId }));
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新续费门槛失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** 读取：所有登录用户（UI 顶部展示用）；写入：super_admin */
export const GET = withAuth(handleGet);
export const PATCH = withAuth(handlePatch);
