/**
 * GET /api/admin/jobs — 列出所有 BullMQ 任务 + 各队列状态
 *
 * 仅 super_admin 可访问。
 * 返回 catalog 元数据 + 每个队列的 waiting/active/completed/failed/delayed 数量
 * + 下一次 cron 触发时间（若有）。
 */

import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, forbidden, serverError } from "@/lib/api-response";
import { JOB_CATALOG, isCronSchedule, isIntervalSchedule } from "@/lib/jobs/catalog";
import { getQueue } from "@/lib/jobs/queue";

async function handleGet(_req: NextRequest, ctx: AuthContext) {
  if (!ctx.isSuperAdmin) return forbidden("仅 super_admin 可访问任务管理");
  try {
    const items = await Promise.all(
      JOB_CATALOG.map(async (cfg) => {
        const q = getQueue(cfg.name);
        const [counts, repeatables, isPaused] = await Promise.all([
          q.getJobCounts("waiting", "active", "completed", "failed", "delayed", "paused"),
          q.getRepeatableJobs(),
          q.isPaused(),
        ]);
        const myRepeat = repeatables.find((r) => r.name === cfg.name);
        const scheduleDesc = isCronSchedule(cfg.schedule)
          ? `${cfg.schedule.cron} (${cfg.schedule.tz})`
          : isIntervalSchedule(cfg.schedule)
            ? `every ${cfg.schedule.every}ms`
            : "on-demand";
        return {
          name: cfg.name,
          description: cfg.description,
          owner: cfg.owner,
          schedule: scheduleDesc,
          idempotencyKey: cfg.idempotencyKey,
          runbook: cfg.runbook,
          manualTriggerable: cfg.manualTriggerable,
          concurrency: cfg.concurrency ?? 1,
          nextRunAt: myRepeat?.next ?? null,
          paused: isPaused,
          counts,
        };
      }),
    );
    return success({ items, total: items.length });
  } catch (e) {
    return serverError(e, "读取任务列表失败");
  }
}

export const GET = withAuth(handleGet);
