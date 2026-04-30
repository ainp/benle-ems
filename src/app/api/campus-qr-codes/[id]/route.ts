import { NextRequest } from "next/server";
import { withAuth } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** PUT /api/campus-qr-codes/[id] — 编辑应急码 */
async function handlePut(request: NextRequest, _ctx: unknown, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    // 允许部分更新
    const { name, imageUrl, sortOrder, isActive } = body;
    const record = await prisma.campusQrCode.update({
      where: { id },
      data: {
        ...(name !== undefined && { name }),
        ...(imageUrl !== undefined && { imageUrl }),
        ...(sortOrder !== undefined && { sortOrder }),
        ...(isActive !== undefined && { isActive }),
      },
    });
    return success(record);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PUT = withAuth(handlePut, { permission: "settings:write" });
