import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createCouponTemplateSchema } from "@/schemas/promotion";
import { queryCouponTemplates, createCouponTemplate } from "@/services/promotion.service";
import { success, error } from "@/lib/api-response";

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const campusId = request.nextUrl.searchParams.get("campusId") || undefined;
    const data = await queryCouponTemplates(campusId);
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createCouponTemplateSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const template = await createCouponTemplate(parsed.data);
    return success(template);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "promotions:read" });
export const POST = withAuth(handlePost, { permission: "promotions:write" });
