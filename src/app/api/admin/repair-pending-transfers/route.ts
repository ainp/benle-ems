/**
 * v3.7.1 prod 修复入口：批量激活 pending PeriodTransfer（按 upgradeOrderId）
 *
 * 用途：v3.7.1 上线前的补差订单已支付（status≥5）但 PeriodTransfer 仍 pending —
 * 这些转期被卡住等 T+1 对账，本接口主动激活让转期立即到位。
 *
 * 权限：settings:write（仅 super_admin / campus_admin）
 *
 * 用法：
 *  GET  /api/admin/repair-pending-transfers              # 扫候选（DRY_RUN）
 *  POST /api/admin/repair-pending-transfers              # 实际激活全部候选
 *  POST /api/admin/repair-pending-transfers
 *    body: { upgradeOrderIds: ["...", "..."] }           # 仅激活指定订单
 */
import { NextRequest } from "next/server";
import { withAuth } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";
import { activatePendingTransfers } from "@/services/period-transfer.service";
import { triggerAgreementPdfGenerationAsync } from "@/lib/period-transfer-helpers";
import { success, error } from "@/lib/api-response";

async function findCandidates() {
  const transfers = await prisma.periodTransfer.findMany({
    where: { status: "pending", upgradeOrderId: { not: null } },
    select: {
      id: true,
      splitMode: true,
      transferKind: true,
      consumedHoursAtSplit: true,
      priceDeltaCents: true,
      upgradeOrderId: true,
      upgradeOrder: { select: { no: true, status: true, payPrice: true } },
      fromPeriod: {
        select: {
          seqNo: true, season: true, seasonYear: true,
          consumedHours: true, periodHours: true,
          orderItem: { select: { order: { select: { id: true, no: true } } } },
        },
      },
    },
  });
  return transfers.filter((t) => t.upgradeOrder && t.upgradeOrder.status >= 5);
}

async function handleGet() {
  try {
    const eligible = await findCandidates();
    return success({
      count: eligible.length,
      transfers: eligible.map((t) => ({
        id: t.id,
        splitMode: t.splitMode,
        transferKind: t.transferKind,
        consumedHoursAtSplit: t.consumedHoursAtSplit,
        priceDeltaCents: t.priceDeltaCents,
        upgradeOrder: { id: t.upgradeOrderId, no: t.upgradeOrder?.no, status: t.upgradeOrder?.status, payPrice: t.upgradeOrder?.payPrice },
        fromPeriod: {
          seqNo: t.fromPeriod.seqNo,
          season: t.fromPeriod.season, seasonYear: t.fromPeriod.seasonYear,
          consumedHours: t.fromPeriod.consumedHours, periodHours: t.fromPeriod.periodHours,
        },
        mainOrder: t.fromPeriod.orderItem.order,
      })),
    });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "scan failed", 500);
  }
}

async function handlePost(request: NextRequest) {
  try {
    let upgradeOrderIds: string[] | undefined;
    try {
      const body = (await request.json().catch(() => null)) as { upgradeOrderIds?: string[] } | null;
      upgradeOrderIds = body?.upgradeOrderIds;
    } catch {
      // 无 body 视为全量
    }

    const eligible = await findCandidates();
    const targets = upgradeOrderIds && upgradeOrderIds.length > 0
      ? eligible.filter((t) => upgradeOrderIds!.includes(t.upgradeOrderId!))
      : eligible;

    if (targets.length === 0) {
      return success({ activated: 0, results: [], message: "无候选 transfer 需要激活" });
    }

    const byOrderId = new Map<string, string[]>();
    for (const t of targets) {
      if (!t.upgradeOrderId) continue;
      const arr = byOrderId.get(t.upgradeOrderId) ?? [];
      arr.push(t.id);
      byOrderId.set(t.upgradeOrderId, arr);
    }

    const results: Array<{ orderId: string; ok: boolean; activated?: number; pdfCount?: number; error?: string }> = [];
    const allPdfIds: string[] = [];

    for (const [orderId, transferIds] of byOrderId) {
      try {
        const r = await runScopedTx(async (tx) => {
          return activatePendingTransfers(tx, transferIds, orderId);
        });
        allPdfIds.push(...r.newAgreementIds);
        results.push({ orderId, ok: true, activated: r.activated, pdfCount: r.newAgreementIds.length });
      } catch (e) {
        results.push({ orderId, ok: false, error: e instanceof Error ? e.message : "unknown" });
      }
    }

    if (allPdfIds.length > 0) {
      triggerAgreementPdfGenerationAsync(allPdfIds);
    }

    return success({
      activated: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "repair failed", 500);
  }
}

// M2.6 阶段 3：扫全库 pending 转期（跨 org）+ activatePendingTransfers 跨 org 写 → 整 handler 显式 runWithRlsBypass。
export const GET = withAuth(() => runWithRlsBypass(() => handleGet()), { permission: "settings:write" });
export const POST = withAuth(
  (req: NextRequest) => runWithRlsBypass(() => handlePost(req)),
  { permission: "settings:write" },
);
