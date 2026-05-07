import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, notFound } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";

type RouteParams = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  classId: z.string().nullable(),
});

/**
 * PATCH /api/order-item-periods/:id
 * 更新订单项期的 classId（排班）
 * 校验：
 *   - 订单 status 有效
 *   - 班级.courseId 与订单项.courseId 匹配
 *   - 权限：同现有订单的 campus/sales 行级规则
 */
async function handlePatch(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const period = await prisma.orderItemPeriod.findUnique({
      where: { id },
      include: {
        orderItem: {
          select: { id: true, courseId: true, order: { select: { id: true, campusId: true, sellerId: true, status: true, deletedAt: true } } },
        },
      },
    });
    if (!period) return notFound("订单期不存在");
    if (period.orderItem.order.deletedAt) return error("VALIDATION_ERROR", "订单已删除");

    // 行级权限校验（与订单详情路由一致）
    const scope = getDataScope(ctx);
    if (scope === "teacher") return error("FORBIDDEN", "教师无权修改订单", 403);
    if (scope === "campus" && !canAccessCampus(ctx, period.orderItem.order.campusId)) {
      return error("FORBIDDEN", "无权访问其他校区的订单", 403);
    }
    if (scope === "sales" && period.orderItem.order.sellerId !== ctx.userId) {
      return error("FORBIDDEN", "无权访问其他顾问的订单", 403);
    }

    // 如果已消耗任何课时，禁止修改班级（避免考勤归属错乱）
    if (period.consumedHours > 0) {
      return error("VALIDATION_ERROR", "该期已开始上课，不允许修改班级");
    }

    if (parsed.data.classId) {
      const cls = await prisma.class.findUnique({
        where: { id: parsed.data.classId },
        select: { id: true, courseId: true, campusId: true, deletedAt: true },
      });
      if (!cls || cls.deletedAt) return error("VALIDATION_ERROR", "班级不存在");
      if (period.orderItem.courseId && cls.courseId !== period.orderItem.courseId) {
        return error("VALIDATION_ERROR", "班级课程与订单课程不一致");
      }
    }

    const updated = await prisma.orderItemPeriod.update({
      where: { id },
      data: { classId: parsed.data.classId },
      include: { class: { select: { id: true, no: true, name: true } } },
    });
    return success(updated);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PATCH = withAuth(handlePatch, { permission: "orders:write" });
