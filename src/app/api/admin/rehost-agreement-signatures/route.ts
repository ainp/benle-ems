import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { rehostAgreementSignatures } from "@/services/file-rehost.service";

/**
 * POST /api/admin/rehost-agreement-signatures
 *
 * 把迁移合同的家长手写签名图从旧系统 CDN（statics.beloveddrama.com 等 http 外链）收编到自有七牛私有 Bucket，
 * signatureUrl 改为 `/api/file/{key}`。背景：06x 回填先指旧 CDN（活着但旧基建寿命未知），本接口持久化使
 * PDF 生成不再依赖旧系统存活。
 *
 * 入参 body：{ dryRun?: boolean = true, limit?: number = 500, orderNo?: string }
 * 出参：RehostSummary { kind, scanned, migrated, remaining, dryRun, results }
 *
 * 逻辑收敛到 file-rehost.service（与重迁 SOP / migrate-campus-seals 单一真相源）。
 * 幂等分批：处理后 signatureUrl 变 /api/file 不再命中；remaining>0 时调用方继续分批。仅 super_admin。
 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅 super_admin 可调用", 403);
    }
    const body = await request.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false; // 默认 true
    const limit = Number(body?.limit) || 500;
    const orderNo = typeof body?.orderNo === "string" ? body.orderNo : undefined;
    const summary = await rehostAgreementSignatures({ dryRun, limit, orderNo });
    return success(summary);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "re-host 失败", 500);
  }
}

export const POST = withAuth(handlePost);
