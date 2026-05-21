/**
 * 单任务管理 API（仅 super_admin）
 *
 * GET  /api/admin/jobs/[name]            — 详情（含最近 20 条 failed/completed）
 * POST /api/admin/jobs/[name]            — body.action = "run" | "pause" | "resume" | "retry-failed"
 */

import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, forbidden, notFound, serverError } from "@/lib/api-response";
import { findJob, isJobAction, type JobAction } from "@/lib/jobs/catalog";
import { getQueue } from "@/lib/jobs/queue";

type RouteCtx = { params: Promise<{ name: string }> };

async function handleGet(_req: NextRequest, ctx: AuthContext, route: RouteCtx) {
  if (!ctx.isSuperAdmin) return forbidden("仅 super_admin");
  const { name } = await route.params;
  const cfg = findJob(name);
  if (!cfg) return notFound(`未知任务: ${name}`);

  try {
    const q = getQueue(name);
    const [counts, recentFailed, recentCompleted, isPaused] = await Promise.all([
      q.getJobCounts("waiting", "active", "completed", "failed", "delayed", "paused"),
      q.getJobs(["failed"], 0, 19, false),
      q.getJobs(["completed"], 0, 19, false),
      q.isPaused(),
    ]);

    const fmt = (j: Awaited<ReturnType<typeof q.getJobs>>[number]) => ({
      id: j.id,
      attemptsMade: j.attemptsMade,
      failedReason: j.failedReason,
      timestamp: j.timestamp,
      processedOn: j.processedOn,
      finishedOn: j.finishedOn,
      returnvalue: j.returnvalue,
    });

    return success({
      name,
      description: cfg.description,
      owner: cfg.owner,
      idempotencyKey: cfg.idempotencyKey,
      runbook: cfg.runbook,
      schedule: cfg.schedule,
      manualTriggerable: cfg.manualTriggerable,
      concurrency: cfg.concurrency ?? 1,
      paused: isPaused,
      counts,
      recentFailed: recentFailed.map(fmt),
      recentCompleted: recentCompleted.map(fmt),
    });
  } catch (e) {
    return serverError(e, "读取任务详情失败");
  }
}

async function handlePost(req: NextRequest, ctx: AuthContext, route: RouteCtx) {
  if (!ctx.isSuperAdmin) return forbidden("仅 super_admin");
  const { name } = await route.params;
  const cfg = findJob(name);
  if (!cfg) return notFound(`未知任务: ${name}`);

  let action: JobAction;
  let payload: Record<string, unknown> = {};
  try {
    const body = await req.json();
    const raw = body?.action;
    if (!isJobAction(raw)) return error("BAD_REQUEST", `未知 action: ${String(raw)}`, 400);
    action = raw;
    // 可选 payload：仅 action=run 时透传给 worker handler（如 franchise-monthly-settlement {periodMonth:'YYYY-MM'} 补跑）
    if (body && typeof body.payload === "object" && body.payload !== null) {
      payload = body.payload as Record<string, unknown>;
    }
  } catch {
    return error("BAD_REQUEST", "body 必须是 JSON 且含 action 字段", 400);
  }

  try {
    const q = getQueue(name);
    switch (action) {
      case "run": {
        if (!cfg.manualTriggerable) return error("FORBIDDEN", "该任务禁止手动触发", 403);
        const job = await q.add(`${name}:manual`, payload, { removeOnComplete: { age: 24 * 3600, count: 100 } });
        return success({ jobId: job.id, queuedAt: new Date().toISOString(), payload });
      }
      case "pause": {
        await q.pause();
        return success({ paused: true });
      }
      case "resume": {
        await q.resume();
        return success({ paused: false });
      }
      case "retry-failed": {
        const failed = await q.getJobs(["failed"], 0, 99, false);
        await Promise.all(failed.map((j) => j.retry()));
        return success({ retried: failed.length });
      }
    }
  } catch (e) {
    return serverError(e, "操作失败");
  }
}

export const GET = withAuth<RouteCtx>(handleGet);
export const POST = withAuth<RouteCtx>(handlePost);
