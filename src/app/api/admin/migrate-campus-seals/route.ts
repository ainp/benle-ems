import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { rehostCampusSeals } from "@/services/file-rehost.service";

/**
 * POST /api/admin/migrate-campus-seals
 *
 * 把校区合同章从旧系统 CDN（statics.beloveddrama.com 等 http 外链）收编到自有七牛私有 Bucket，
 * contractSealUrl 改为 `/api/file/{key}`（与新上传出口一致）。背景：CSP 不含旧域名裂图 + 旧基建退役外链失效。
 *
 * 入参 body：{ dryRun?: boolean = true }（默认仅 HEAD 探测，不下载不写库）
 * 出参：RehostSummary { kind, scanned, migrated, remaining, dryRun, results }
 *
 * 逻辑收敛到 file-rehost.service（与重迁 SOP / rehost-agreement-signatures 单一真相源）。
 * 幂等：已是 /api/file 的不扫；仅 super_admin（容器内执行，用容器七牛凭据）。
 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅 super_admin 可调用迁移", 403);
    }
    const body = await request.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false; // 默认 true
    const summary = await rehostCampusSeals({ dryRun });
    return success(summary);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "迁移失败", 500);
  }
}

export const POST = withAuth(handlePost);
