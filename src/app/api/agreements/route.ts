import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createAgreementSchema, agreementQuerySchema } from "@/schemas/promotion";
import { createAgreement, queryAgreements, AgreementAccessDeniedError, buildAgreementScope } from "@/services/agreement.service";
import { success, paginated, error, forbidden } from "@/lib/api-response";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const parsed = agreementQuerySchema.safeParse({
      orderId: sp.get("orderId") || undefined,
      status: sp.get("status") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await queryAgreements(parsed.data, buildAgreementScope(ctx));
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    if (e instanceof AgreementAccessDeniedError) return forbidden(e.message);
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createAgreementSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const agreement = await createAgreement(parsed.data, buildAgreementScope(ctx));
    return success(agreement);
  } catch (e) {
    if (e instanceof AgreementAccessDeniedError) return forbidden(e.message);
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
export const POST = withAuth(handlePost, { permission: "orders:write" });
