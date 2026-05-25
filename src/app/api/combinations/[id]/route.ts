import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { deleteCombination } from "@/services/promotion.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

async function handleDelete(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteCombination(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const DELETE = withAuth(handleDelete, { permission: "promotions:write" });
