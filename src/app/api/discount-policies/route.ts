import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import {
  discountPolicySchema,
  updateDiscountPolicySchema,
  discountPolicyQuerySchema,
} from "@/schemas/discount-policy";
import {
  queryDiscountPolicies,
  getActiveDiscountPolicies,
  createDiscountPolicy,
  updateDiscountPolicy,
  deleteDiscountPolicy,
} from "@/services/discount-policy.service";
import { success, error } from "@/lib/api-response";

/** GET: 查询优惠政策列表 */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // simple=true: 返回所有启用政策（供订单创建选择，仅登录即可）
    // 可叠加 businessType=new|renew 过滤
    if (sp.get("simple") === "true") {
      const bt = sp.get("businessType");
      const data = await getActiveDiscountPolicies(
        bt === "new" || bt === "renew" ? bt : undefined,
      );
      return success(data);
    }

    const parsed = discountPolicyQuerySchema.safeParse({
      status: sp.get("status") ?? undefined,
      businessType: sp.get("businessType") ?? undefined,
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const { items, total } = await queryDiscountPolicies(parsed.data);
    return success(items, { total, page: parsed.data.page ?? 1, pageSize: parsed.data.pageSize ?? 50 });
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST: 创建优惠政策 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = discountPolicySchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const policy = await createDiscountPolicy(parsed.data);
    return success(policy);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT: 更新优惠政策 */
async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const { id, ...rest } = body;
    if (!id) return error("VALIDATION_ERROR", "缺少 id");
    const parsed = updateDiscountPolicySchema.safeParse(rest);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const policy = await updateDiscountPolicy(id, parsed.data);
    return success(policy);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE: 删除优惠政策 */
async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少 id");
    await deleteDiscountPolicy(id);
    return success(null);
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

// simple=true 在 handler 内部判断，GET 不传 permission 以支持 simple 模式降级
export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost, { permission: "promotions:write" });
export const PUT = withAuth(handlePut, { permission: "promotions:write" });
export const DELETE = withAuth(handleDelete, { permission: "promotions:write" });
