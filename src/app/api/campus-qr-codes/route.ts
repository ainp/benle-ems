import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { campusQrCodeSchema } from "@/schemas/finance";
import { success, error, forbidden } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

/** GET /api/campus-qr-codes?campusId=xxx — 查询校区应急码 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const campusId = resolveCampusFilter(ctx, request.nextUrl.searchParams.get("campusId"));
    const where: Record<string, unknown> = {};
    if (campusId) where.campusId = campusId;

    const data = await prisma.campusQrCode.findMany({
      where,
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
      include: { campus: { select: { id: true, name: true } } },
    });
    return success(data);
  } catch (e) {
    if (e instanceof CampusForbiddenError) return forbidden(e.message);
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/campus-qr-codes — 新增应急码 */
async function handlePost(request: NextRequest) {
  try {
    const body = await request.json();
    const input = campusQrCodeSchema.parse(body);
    const record = await prisma.campusQrCode.create({ data: input });
    return success(record);
  } catch (e) {
    if (e instanceof Error && e.name === "ZodError") {
      const issues = (e as unknown as { issues?: Array<{ path: (string | number)[]; message: string }> }).issues;
      const detail = issues?.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") ?? "";
      return error("VALIDATION_ERROR", detail || "参数验证失败", 400);
    }
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/campus-qr-codes?id=xxx — 删除应急码 */
async function handleDelete(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return error("VALIDATION_ERROR", "缺少 id 参数", 400);
  await prisma.campusQrCode.delete({ where: { id } });
  return success({ success: true });
}

export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost, { permission: "settings:write" });
export const DELETE = withAuth(handleDelete, { permission: "settings:write" });
