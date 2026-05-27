import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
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
          select: {
            id: true,
            courseId: true,
            order: { select: { id: true, campusId: true, sellerId: true, studentId: true, status: true, deletedAt: true } },
          },
        },
      },
    });
    if (!period) return notFound("订单期不存在");
    if (period.orderItem.order.deletedAt) return error("VALIDATION_ERROR", "订单已删除");

    // 状态守卫：订单未支付（status<5）时无课时，禁止选班；放行"取消排班"（newClassId=null）
    if (parsed.data.classId !== null && period.orderItem.order.status < 5) {
      return error("VALIDATION_ERROR", "订单尚未支付，无课时可排班");
    }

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

    const studentId = period.orderItem.order.studentId;
    const newClassId = parsed.data.classId;
    if (newClassId) {
      const cls = await prisma.class.findUnique({
        where: { id: newClassId },
        select: { id: true, courseId: true, campusId: true, season: true, seasonYear: true, maxStudent: true, deduct: true, deletedAt: true },
      });
      if (!cls || cls.deletedAt) return error("VALIDATION_ERROR", "班级不存在");
      if (period.orderItem.courseId && cls.courseId !== period.orderItem.courseId) {
        return error("VALIDATION_ERROR", "班级课程与订单课程不一致");
      }
      const periodIsSeasonal = period.season != null && period.seasonYear != null;
      const classIsSeasonal = cls.season != null && cls.seasonYear != null;
      if (periodIsSeasonal !== classIsSeasonal) {
        return error("VALIDATION_ERROR", periodIsSeasonal
          ? "该期为分季节课程，不能分到滚动开课班级"
          : "该期为滚动开课，不能分到分季节班级");
      }
      if (periodIsSeasonal && (cls.season !== period.season || cls.seasonYear !== period.seasonYear)) {
        return error("VALIDATION_ERROR", "班级季节与订单期季节不一致");
      }
      const periodRemain = period.periodHours - period.consumedHours;
      if (cls.deduct > 0 && periodRemain < cls.deduct) {
        return error("VALIDATION_ERROR", `该期剩余课时 ${periodRemain} 节，不足班级扣课时 ${cls.deduct} 节`);
      }
      // 仅当学生当前不在该班才占新名额
      if (cls.maxStudent > 0) {
        const alreadyIn = await prisma.classStudent.findUnique({
          where: { classId_studentId: { classId: newClassId, studentId } },
          select: { status: true },
        });
        if (alreadyIn?.status !== 1) {
          const currentCount = await prisma.classStudent.count({
            where: { classId: newClassId, status: 1 },
          });
          if (currentCount + 1 > cls.maxStudent) {
            return error("VALIDATION_ERROR", `班级人数已满（上限 ${cls.maxStudent}）`);
          }
        }
      }
    }

    // 双向联动：写 period.classId 同时维护 ClassStudent；取消排班时不删 ClassStudent
    // （学生可能还有其他期在该班）
    const updated = await runScopedTx(async (tx) => {
      const u = await tx.orderItemPeriod.update({
        where: { id },
        data: { classId: newClassId },
        include: { class: { select: { id: true, no: true, name: true } } },
      });
      if (newClassId) {
        await tx.classStudent.upsert({
          where: { classId_studentId: { classId: newClassId, studentId } },
          create: { classId: newClassId, studentId, status: 1 },
          update: { status: 1 },
        });
      }
      return u;
    });
    return success(updated);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PATCH = withAuth(handlePatch, { permission: "orders:write" });
