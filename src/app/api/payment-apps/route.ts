import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createPaymentAppSchema } from "@/schemas/finance";
import { queryPaymentApps, createPaymentApp } from "@/services/finance.service";
import { success, error } from "@/lib/api-response";

async function handleGet(_request: NextRequest, _ctx: AuthContext) {
  try {
    const data = await queryPaymentApps();
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询支付应用失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createPaymentAppSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const app = await createPaymentApp(parsed.data);
    return success(app);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建支付应用失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
export const POST = withAuth(handlePost, { permission: "finance:write" });
