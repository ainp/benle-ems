import { NextRequest } from "next/server";
import { createDepositSchema } from "@/schemas/deposit";
import { getDepositsByStudent, getAvailableDeposits, createDeposit, refundDeposit } from "@/services/deposit.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/deposits?studentId=xxx&available=true — 查询定金 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const studentId = sp.get("studentId");
    if (!studentId) return error("VALIDATION_ERROR", "缺少 studentId");

    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    const available = sp.get("available");
    if (available === "true") {
      const deposits = await getAvailableDeposits(studentId, orgScope);
      return success(deposits);
    }
    const deposits = await getDepositsByStudent(studentId, orgScope);
    return success(deposits);
  } catch {
    return error("INTERNAL_ERROR", "查询定金失败", 500);
  }
}

/** POST /api/deposits — 收取定金 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createDepositSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const deposit = await createDeposit(parsed.data, {
      userId: ctx.userId,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success(deposit);
  } catch (e) {
    const message = e instanceof Error ? e.message : "收取定金失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/deposits — 退还定金 */
async function handlePut(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.id) return error("VALIDATION_ERROR", "缺少定金 ID");
    const deposit = await refundDeposit(body.id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(deposit);
  } catch (e) {
    const message = e instanceof Error ? e.message : "退还失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
export const POST = withAuth(handlePost, { permission: "orders:write" });
export const PUT = withAuth(handlePut, { permission: "orders:write" });
