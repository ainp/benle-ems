import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { saveAnnotationSchema } from "@/schemas/homework";
import { saveAnnotation } from "@/services/homework.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** PUT /api/homework-attachments/[id]/annotate — 保存图片批改标注 */
async function handlePut(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = saveAnnotationSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await saveAnnotation(id, parsed.data.annotations);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "保存标注失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PUT = withAuth(handlePut, { permission: "classes:write" });
