/**
 * v3.7.2 一次性数据迁移：合并 partial 新期回原期
 *
 * 触发场景：v3.7.2 之前 partial 转期会新建"补满期"P_new + 原期 P1 缩水到 4 节，
 * 总期数 +1。v3.7.2 改成直接修改原期，期数恒定。本接口扫描存量做合并：
 *   - 找 PeriodTransfer.splitMode=partial && newPeriodId 非空 的记录
 *   - 把新期 P_new 的字段（season/seasonYear/tuition/periodHours/textbook）merge 回原期 P1
 *   - 删除新期的合同 + 删除新期 OrderItemPeriod
 *   - PeriodTransfer.newPeriodId 置 null（保留 splitMode + consumedHoursAtSplit 审计）
 *
 * 权限：settings:write
 *
 * 用法：
 *   GET  /api/admin/migrate-partial-merge-back              # 扫候选（DRY_RUN）
 *   POST /api/admin/migrate-partial-merge-back              # 实际合并
 */
import { NextRequest } from "next/server";
import { withAuth } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";
import { success, error } from "@/lib/api-response";

async function findCandidates() {
  return prisma.periodTransfer.findMany({
    where: { splitMode: "partial", newPeriodId: { not: null }, status: "active" },
    include: {
      fromPeriod: {
        select: {
          id: true, seqNo: true, season: true, seasonYear: true,
          periodHours: true, tuition: true, consumedHours: true, classId: true,
          orderItemId: true,
          orderItem: { select: { order: { select: { id: true, no: true } } } },
        },
      },
      newPeriod: {
        select: {
          id: true, seqNo: true, season: true, seasonYear: true,
          periodHours: true, tuition: true, tuitionOriginal: true,
          textbookGoodsId: true, textbookOriginalPrice: true, textbookPaid: true,
          classId: true,
        },
      },
    },
  });
}

async function handleGet() {
  try {
    const eligible = await findCandidates();
    return success({
      count: eligible.length,
      candidates: eligible.map((t) => ({
        transferId: t.id,
        mainOrder: t.fromPeriod.orderItem.order,
        fromPeriod: {
          id: t.fromPeriod.id, seqNo: t.fromPeriod.seqNo,
          season: t.fromPeriod.season, seasonYear: t.fromPeriod.seasonYear,
          periodHours: t.fromPeriod.periodHours, tuition: t.fromPeriod.tuition,
          consumedHours: t.fromPeriod.consumedHours, classId: t.fromPeriod.classId,
        },
        newPeriod: {
          id: t.newPeriod?.id, seqNo: t.newPeriod?.seqNo,
          season: t.newPeriod?.season, seasonYear: t.newPeriod?.seasonYear,
          periodHours: t.newPeriod?.periodHours, tuition: t.newPeriod?.tuition,
          classId: t.newPeriod?.classId,
        },
      })),
    });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "scan failed", 500);
  }
}

async function handlePost(_request: NextRequest) {
  try {
    const eligible = await findCandidates();
    if (eligible.length === 0) {
      return success({ migrated: 0, message: "无 partial transfer 需要合并" });
    }

    const results: Array<{ transferId: string; ok: boolean; mainOrderNo?: string; error?: string }> = [];

    for (const t of eligible) {
      if (!t.newPeriod) {
        results.push({ transferId: t.id, ok: false, error: "newPeriod 引用为空" });
        continue;
      }
      const newP = t.newPeriod;
      const fromId = t.fromPeriod.id;
      const newId = newP.id;
      const mainOrderNo = t.fromPeriod.orderItem.order.no;

      try {
        await runScopedTx(async (tx) => {
          // 1. 把新期 P_new 的字段 merge 回原期 P1（保持 consumedHours 不变 = 已上 4 节）
          await tx.orderItemPeriod.update({
            where: { id: fromId },
            data: {
              season: newP.season,
              seasonYear: newP.seasonYear,
              periodHours: newP.periodHours,
              tuition: newP.tuition,
              tuitionOriginal: newP.tuitionOriginal,
              tuitionDiscount: 0,
              textbookGoodsId: newP.textbookGoodsId,
              textbookOriginalPrice: newP.textbookOriginalPrice,
              textbookPaid: newP.textbookPaid,
              classId: newP.classId,
              // 清除"缩水"审计字段（v3.7.1 拆期遗留，对齐 v3.7.2 不缩水语义）
              originPeriodHours: null,
              refundedAt: null, // 原期被退费？应不会，但兜底清除避免误标
              refundAmount: null,
            },
          });

          // 2. 把新期的合同迁移到原期（更新 orderItemPeriodId 指向）
          await tx.agreement.updateMany({
            where: { orderItemPeriodId: newId },
            data: { orderItemPeriodId: fromId },
          });

          // 3. PeriodTransfer.newPeriodId 置 null（保留 splitMode + consumedHoursAtSplit 审计）
          await tx.periodTransfer.update({
            where: { id: t.id },
            data: { newPeriodId: null },
          });

          // 4. 删除新期 OrderItemPeriod（合同已 reparent 到 fromPeriod，可安全删）
          await tx.orderItemPeriod.delete({ where: { id: newId } });

          // 5. reseq 该 OrderItem 下所有期 seqNo
          const { reseqOrderItemPeriods } = await import("@/lib/period-transfer-helpers");
          await reseqOrderItemPeriods(tx, t.fromPeriod.orderItemId);
        });
        results.push({ transferId: t.id, ok: true, mainOrderNo });
      } catch (e) {
        results.push({ transferId: t.id, ok: false, mainOrderNo, error: e instanceof Error ? e.message : "unknown" });
      }
    }

    return success({
      migrated: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "migrate failed", 500);
  }
}

// M2.6 阶段 3：扫全库 partial 转期（跨 org）一次性合并迁移 → 整 handler 显式 runWithRlsBypass。
export const GET = withAuth(() => runWithRlsBypass(() => handleGet()), { permission: "settings:write" });
export const POST = withAuth(
  (req: NextRequest) => runWithRlsBypass(() => handlePost(req)),
  { permission: "settings:write" },
);
