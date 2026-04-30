import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { setSetting, resetSetting, getSetting } from "@/lib/system-settings";
import { SYSTEM_SETTING_DEFAULTS } from "@/lib/system-settings-defaults";

async function ensureSuperAdmin(ctx: AuthContext) {
  if (!isSuperAdmin(ctx.roles)) {
    return error("FORBIDDEN", "仅超级管理员可修改系统配置", 403);
  }
  return null;
}

/** PUT /api/system-settings/:key — 修改配置 */
async function handlePut(
  request: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ key: string }> },
) {
  const forbidden = await ensureSuperAdmin(ctx);
  if (forbidden) return forbidden;

  const { key } = await params;
  if (!SYSTEM_SETTING_DEFAULTS[key]) {
    return error("VALIDATION_ERROR", `未知配置项：${key}`);
  }
  const body = (await request.json()) as { value?: string };
  if (typeof body.value !== "string") {
    return error("VALIDATION_ERROR", "value 必须是字符串");
  }
  // 简单校验代理 URL 格式
  if (key.startsWith("proxy.") && !/^https?:\/\//.test(body.value)) {
    return error("VALIDATION_ERROR", "代理地址必须以 http:// 或 https:// 开头");
  }
  try {
    await setSetting(key, body.value.trim());
    const newValue = await getSetting(key);
    return success({ key, value: newValue });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "保存失败";
    return error("INTERNAL_ERROR", msg, 500);
  }
}

/** DELETE /api/system-settings/:key — 重置为默认值 */
async function handleDelete(
  _req: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ key: string }> },
) {
  const forbidden = await ensureSuperAdmin(ctx);
  if (forbidden) return forbidden;

  const { key } = await params;
  if (!SYSTEM_SETTING_DEFAULTS[key]) {
    return error("VALIDATION_ERROR", `未知配置项：${key}`);
  }
  await resetSetting(key);
  const value = await getSetting(key);
  return success({ key, value, isDefault: true });
}

export const PUT = withAuth(handlePut);
export const DELETE = withAuth(handleDelete);
