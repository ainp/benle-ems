import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { batchCreateCodeSchema } from "@/schemas/promotion";
import { batchCreateCodes } from "@/services/promotion.service";
import { success, error } from "@/lib/api-response";

/** POST /api/promotion-codes/batch — 批量生成优惠码 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = batchCreateCodeSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await batchCreateCodes(parsed.data);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "生成失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "promotions:write" });
