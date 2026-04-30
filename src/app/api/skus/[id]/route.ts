import { NextRequest } from "next/server";
import { updateSku, deleteSku } from "@/services/course.service";
import { updateSkuSchema } from "@/schemas/course";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

type RouteParams = { params: Promise<{ id: string }> };

async function handlePut(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = updateSkuSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const sku = await updateSku(id, parsed.data);
    return success(sku);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新规格失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handleDelete(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteSku(id);
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除规格失败";
    if ((e as Error).message.includes("已被订单使用")) {
      return error("CONFLICT", (e as Error).message, 409);
    }
    return error("INTERNAL_ERROR", (e as Error).message, 500);
  }
}

export const PUT = withAuth(handlePut, { permission: "products:write" });
export const DELETE = withAuth(handleDelete, { permission: "products:write" });
