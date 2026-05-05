import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/**
 * GET /api/skus/missing-tier-b
 * 列出未配置优惠档的 SKU（任一 period 模板的 tuitionB 或 textbookPriceB 为 null）
 * 用于 UI 引导用户补填，避免郊区校区下单使用错误金额。
 */
async function handleGet(_request: NextRequest, _ctx: AuthContext) {
  try {
    const skus = await prisma.courseSku.findMany({
      where: {
        course: { deletedAt: null, status: 1 },
        periodTemplates: {
          some: {
            OR: [
              { tuitionB: null },
              { textbookPriceB: null, textbookGoodsId: { not: null } }, // 仅当绑定了教材才提示教材档位
            ],
          },
        },
      },
      select: {
        id: true,
        name: true,
        period: true,
        price: true,
        priceB: true,
        course: { select: { id: true, name: true, category: { select: { name: true } } } },
        periodTemplates: {
          orderBy: { seqNo: "asc" },
          select: {
            seqNo: true,
            tuition: true,
            tuitionB: true,
            textbookGoodsId: true,
            textbookPrice: true,
            textbookPriceB: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });

    const result = skus.map((s) => {
      const missingPeriods: number[] = [];
      const missingTextbookPeriods: number[] = [];
      for (const t of s.periodTemplates) {
        if (t.tuitionB == null) missingPeriods.push(t.seqNo);
        if (t.textbookGoodsId && t.textbookPriceB == null) missingTextbookPeriods.push(t.seqNo);
      }
      return {
        id: s.id,
        name: s.name,
        period: s.period,
        price: s.price,
        priceB: s.priceB,
        courseId: s.course.id,
        courseName: s.course.name,
        categoryName: s.course.category?.name ?? null,
        missingTuitionBPeriods: missingPeriods,
        missingTextbookPriceBPeriods: missingTextbookPeriods,
      };
    });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "products:read" });
