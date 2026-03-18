import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { issueCouponSchema } from "@/schemas/promotion";
import { issueCoupons } from "@/services/promotion.service";
import { success, error } from "@/lib/api-response";

/** POST /api/coupons/issue — 向学生发放优惠券 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = issueCouponSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await issueCoupons(parsed.data);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "发放失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "promotions:write" });
