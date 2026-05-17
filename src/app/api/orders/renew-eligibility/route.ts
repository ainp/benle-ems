import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { isRenewEligible, autoJudgeOrderBusinessType } from "@/services/discount-eligibility";
import { success, error } from "@/lib/api-response";

/**
 * GET /api/orders/renew-eligibility
 *
 * 入参（query）：
 *  - studentId: string
 *  - courseCategoryId?: string  // 单 category 判定
 *  - skuIds?: string[]          // 多 SKU 聚合判定（重复参数，与 courseCategoryId 二选一）
 *
 * 出参（success.data）：
 *  - businessType: 'new' | 'renew'         // 聚合后的整单业务类型
 *  - perCategory: [{ categoryId, result }] // 各 category 资格明细
 *  - eligibilitySingle?: RenewEligibilityResult // courseCategoryId 模式下的单条结果
 */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const { searchParams } = new URL(request.url);
    const studentId = searchParams.get("studentId");
    if (!studentId) return error("VALIDATION_ERROR", "缺少 studentId");

    const categoryId = searchParams.get("courseCategoryId");
    const skuIds = searchParams.getAll("skuIds");

    if (categoryId) {
      const result = await isRenewEligible(studentId, categoryId);
      return success({
        businessType: result.eligible ? "renew" : "new",
        perCategory: [{ categoryId, result }],
        eligibilitySingle: result,
      });
    }
    if (skuIds.length > 0) {
      const judge = await autoJudgeOrderBusinessType(studentId, skuIds);
      return success(judge);
    }
    return error("VALIDATION_ERROR", "必须传 courseCategoryId 或 skuIds 之一");
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询续费资格失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
