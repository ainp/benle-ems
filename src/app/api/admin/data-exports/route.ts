import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import {
  createDataExportJob,
  enqueueDataExportJob,
  listDataExportJobs,
} from "@/services/data-export.service";
import {
  createDataExportJobSchema,
  listDataExportJobsSchema,
  EXPORT_STATUS_QUEUED,
  EXPORT_STATUS_PROCESSING,
  EXPORT_STATUS_SUCCESS,
} from "@/schemas/data-export";

/**
 * /api/admin/data-exports — 加盟商数据移交 Job 列表 + 手动入队（M4 阶段 4）
 *
 * GET ?organizationId=xxx
 *   - 权限：franchise:read（super_admin / finance / hq_admin 投影）
 *   - orgScope 守卫：非 HQ 账号若 organizationId 不在 ctx.orgIds → 403
 *
 * POST { organizationId, scope?, format? }
 *   - 权限：franchise:write（仅 super_admin / hq_admin 投影）
 *   - 守卫：① organization 必须 type='franchisee' + status=0（已下线）
 *           ② 30 分钟幂等：若同 org 有 status=0/1/2 且 createdAt > now-30min → 拒绝
 *   - 成功后立即入队（不在 tx 内）
 */

const MANUAL_IDEMPOTENCY_MINUTES = 30;

async function handleGet(req: NextRequest, ctx: AuthContext) {
  try {
    const organizationId = req.nextUrl.searchParams.get("organizationId") ?? undefined;
    const parsed = listDataExportJobsSchema.safeParse({ organizationId });
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return error("VALIDATION_ERROR", first?.message ?? "参数不合法");
    }

    // orgScope 守卫：非 HQ 必须传 organizationId 且命中 orgIds
    if (!ctx.orgScopeAll) {
      if (!parsed.data.organizationId) {
        return forbidden("非总部账号必须指定 organizationId");
      }
      if (!ctx.orgIds.includes(parsed.data.organizationId)) {
        return forbidden("无权访问该加盟商的数据导出记录");
      }
    }

    const rows = await listDataExportJobs({ organizationId: parsed.data.organizationId });
    // BigInt fileSize → string（JSON 序列化安全）
    const safe = rows.map((r) => ({
      ...r,
      fileSize: r.fileSize === null ? null : r.fileSize.toString(),
    }));
    return success(safe);
  } catch (e) {
    return serverError(e, "查询数据导出列表失败");
  }
}

async function handlePost(req: NextRequest, ctx: AuthContext) {
  try {
    const body = await req.json();
    const parsed = createDataExportJobSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "参数不合法");
    }
    const { organizationId } = parsed.data;

    // orgScope 守卫：非 HQ 仅能为自己 org 触发
    if (!ctx.orgScopeAll && !ctx.orgIds.includes(organizationId)) {
      return forbidden("无权为该加盟商触发数据导出");
    }

    // 守卫 ①：organization 必须是已下线加盟商
    const org = await prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true, type: true, status: true, code: true },
    });
    if (!org) return error("NOT_FOUND", "加盟商不存在");
    if (org.type !== "franchisee") {
      return error("INVALID_STATE", "仅 type=franchisee 的加盟商可手动导出数据");
    }
    if (org.status !== 0) {
      return error("INVALID_STATE", "仅已下线（status=0）的加盟商可手动导出数据；请先终止协议");
    }

    // 守卫 ②：30 分钟幂等（避免误点连续入队）
    const since = new Date(Date.now() - MANUAL_IDEMPOTENCY_MINUTES * 60 * 1000);
    const recent = await prisma.dataExportJob.findFirst({
      where: {
        organizationId,
        createdAt: { gte: since },
        status: { in: [EXPORT_STATUS_QUEUED, EXPORT_STATUS_PROCESSING, EXPORT_STATUS_SUCCESS] },
      },
      select: { id: true, status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    if (recent) {
      return error(
        "RATE_LIMITED",
        `近 ${MANUAL_IDEMPOTENCY_MINUTES} 分钟内已有导出任务（id=${recent.id} status=${recent.status}），请等待后再试`,
      );
    }

    const job = await createDataExportJob(parsed.data, { requestedBy: ctx.userId });
    // 不在 tx 内，可直接入队
    // enqueue 失败兜底：写 errorMessage 到 Job 行（保持 status=0），sweeper cron 5min 内会重试
    void enqueueDataExportJob(job.id).catch(async (e) => {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[admin/data-exports POST] enqueue job=${job.id} 失败（待 sweeper 兜底）:`, msg);
      try {
        await prisma.dataExportJob.update({
          where: { id: job.id },
          data: { errorMessage: `enqueue 失败：${msg.slice(0, 500)}` },
        });
      } catch (writeErr) {
        console.error(`[admin/data-exports POST] 写 errorMessage 失败 job=${job.id}:`, writeErr);
      }
    });
    return success({ id: job.id, organizationId: job.organizationId, status: job.status });
  } catch (e) {
    return serverError(e, "创建数据导出任务失败");
  }
}

export const GET = withAuth(handleGet, { permission: "franchise:read" });
export const POST = withAuth(handlePost, { permission: "franchise:write" });
