import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { repairOrphanPendingTransfers } from "@/services/period-transfer.service";
import { success, error } from "@/lib/api-response";

/**
 * POST /api/admin/repair-orphan-period-transfers
 * 一次性修复孤儿数据：补差订单已对账但 PeriodTransfer 仍 pending
 * 仅 super_admin / campus_admin 可调（settings:write）
 */
async function handlePost(_request: NextRequest, ctx: AuthContext) {
  try {
    // M2.6 阶段 3：扫全库孤儿 pending（跨 org）。入口显式 bypass，覆盖 service 顶层 findMany + 逐单 runScopedTx。
    const result = await runWithRlsBypass(() => repairOrphanPendingTransfers(ctx.userId));
    return success(result);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "修复失败", 500);
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
