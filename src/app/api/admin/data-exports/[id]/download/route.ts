import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { error, forbidden, serverError } from "@/lib/api-response";
import { getDataExportJobDownloadUrl } from "@/services/data-export.service";

/**
 * GET /api/admin/data-exports/[id]/download
 *
 * 行为：302 重定向到七牛私有 Bucket 签名 URL（1 小时有效）。
 *
 * 权限：franchise:read
 * 守卫：
 *   - Job 存在 + status=2 + filePath 非空 + 未过期（service 层挡）
 *   - orgScope：非 HQ 必须命中 Job.organizationId
 */

interface RouteContext { params: Promise<{ id: string }> }

async function handleGet(_req: NextRequest, ctx: AuthContext, routeCtx: RouteContext) {
  try {
    const { id } = await routeCtx.params;
    if (!id) return error("VALIDATION_ERROR", "缺少 id");

    // 先验所有权（不依赖 service：service 仅做状态/过期校验）
    const job = await prisma.dataExportJob.findUnique({
      where: { id },
      select: { id: true, organizationId: true },
    });
    if (!job) return error("NOT_FOUND", "导出任务不存在");
    if (!ctx.orgScopeAll && !ctx.orgIds.includes(job.organizationId)) {
      return forbidden("无权下载该加盟商的导出文件");
    }

    const { url } = await getDataExportJobDownloadUrl(id);
    // 302 重定向到七牛签名 URL（浏览器/客户端直接下载）
    return NextResponse.redirect(url, 302);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // service 层抛出的状态错误转为 400
    if (
      msg.includes("尚未成功") ||
      msg.includes("已过期") ||
      msg.includes("文件路径缺失")
    ) {
      return error("INVALID_STATE", msg);
    }
    if (msg.includes("不存在")) {
      return error("NOT_FOUND", msg);
    }
    return serverError(e, "下载数据导出文件失败");
  }
}

export const GET = withAuth<RouteContext>(handleGet, { permission: "franchise:read" });
