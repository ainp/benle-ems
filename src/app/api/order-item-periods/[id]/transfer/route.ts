import { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { transferPeriod, previewTransfer, getTransferHistory } from "@/services/period-transfer.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  toSeason: z.enum(["spring", "summer", "autumn", "winter"]),
  toSeasonYear: z.number().int().min(2000).max(2100),
  toClassId: z.string().nullable().optional(),
  note: z.string().max(500).optional(),
  preview: z.boolean().default(false),
});

/**
 * POST /api/order-item-periods/:id/transfer
 * - body.preview = true 仅预览（返回 kind + 是否需补差）
 * - 否则执行：same/downgrade 立即生效；upgrade 创建 pending transfer 并返回 transferId
 */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const req = {
      fromPeriodId: id,
      toSeason: parsed.data.toSeason,
      toSeasonYear: parsed.data.toSeasonYear,
      toClassId: parsed.data.toClassId ?? null,
      note: parsed.data.note,
      operatorId: ctx.userId,
    };
    if (parsed.data.preview) {
      const data = await previewTransfer(req);
      return success(data);
    }
    const result = await transferPeriod(req);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "转期失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** GET /api/order-item-periods/:id/transfer — 查转期历史 */
async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const history = await getTransferHistory(id);
    return success(history);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
export const POST = withAuth(handlePost, { permission: "orders:write" });
