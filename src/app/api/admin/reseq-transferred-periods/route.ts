import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { reseqAllTransferredOrderItems } from "@/services/period-transfer.service";
import { success, error } from "@/lib/api-response";

/**
 * POST /api/admin/reseq-transferred-periods
 * 一次性数据迁移：把所有有 active 转期记录的 OrderItem 按时间线重排 seqNo
 * 仅 super_admin / campus_admin 可调（settings:write）
 */
async function handlePost(_req: NextRequest, _ctx: AuthContext) {
  try {
    // M2.6 阶段 3：扫全库 active 转期（跨 org）。入口显式 bypass，覆盖 service 顶层 findMany + 逐期 runScopedTx。
    const result = await runWithRlsBypass(() => reseqAllTransferredOrderItems());
    return success(result);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "迁移失败", 500);
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
