import { NextRequest } from "next/server";
import { createSkuSchema } from "@/schemas/course";
import { createSku } from "@/services/course.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/courses/[id]/skus — 添加 SKU */
async function handlePost(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = createSkuSchema.safeParse({ ...body, courseId: id });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const sku = await createSku(parsed.data);
    return success(sku);
  } catch (e) {
    const message = e instanceof Error ? e.message : "添加规格失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "products:write" });
