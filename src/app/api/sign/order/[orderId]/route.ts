import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { success, error, notFound } from "@/lib/api-response";
import { signAgreementPublicSchema } from "@/schemas/promotion";
import { signAndGenerateAgreements } from "@/services/agreement-generator";

type RouteContext = { params: Promise<{ orderId: string }> };

// 公开签约端点：客户凭不可猜的 orderId 访问，无登录 org 上下文。
// 碰 order/agreement/student（均 RLS 表）→ 必须 runWithRlsBypass，
// 否则 M2.6 阶段6 deny-by-default 后查询 0 行、签约全链路挂（同 cron worker 处理）。

/** GET /api/sign/order/[orderId] — 获取订单签署信息（公开，无需鉴权） */
export async function GET(_req: NextRequest, ctx: RouteContext) {
  const { orderId } = await ctx.params;
  return runWithRlsBypass(async () => {
    const order = await prisma.order.findUnique({
      where: { id: orderId, deletedAt: null },
      select: {
        id: true,
        no: true,
        status: true,
        campus: {
          select: {
            name: true,
            contractCompanyName: true,
            contractAddress: true,
            contractPhone: true,
            contractLegalRep: true,
          },
        },
        student: {
          select: {
            name: true,
            mobile: true,
            gender: true,
            birthday: true,
            detail: {
              select: {
                grade: true,
                parentName: true,
                parentIdNo: true,
                parentRelation: true,
                detailAddress: true,
                campusSchool: {
                  select: { schoolDict: { select: { name: true } } },
                },
              },
            },
          },
        },
        items: {
          where: { period: { gt: 0 } },
          select: {
            id: true,
            courseName: true,
            seasonTag: true,
            period: true,
            payPrice: true,
          },
        },
        agreements: {
          select: { id: true, status: true },
          take: 1,
        },
      },
    });

    if (!order) return notFound("订单不存在");

    // 已有合同 → 返回已签署状态
    if (order.agreements.length > 0) {
      return success({
        id: order.id,
        signed: true,
        message: "该订单合同已签署",
      });
    }

    // 无课程项
    if (order.items.length === 0) {
      return error("NO_COURSE_ITEMS", "该订单无课程项，无需签署合同");
    }

    return success(order);
  });
}

/** PUT /api/sign/order/[orderId] — 提交签署（公开，无需鉴权） */
export async function PUT(req: NextRequest, ctx: RouteContext) {
  const { orderId } = await ctx.params;
  return runWithRlsBypass(async () => {
    try {
      const body = await req.json();
      const parsed = signAgreementPublicSchema.safeParse(body);
      if (!parsed.success) {
        return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      }

      const result = await signAndGenerateAgreements(orderId, parsed.data);
      return success(result);
    } catch (e) {
      const message = e instanceof Error ? e.message : "签署失败";
      // 区分业务异常和系统异常
      if (message.includes("已签署") || message.includes("不存在") || message.includes("无课程项")) {
        return error("BUSINESS_ERROR", message);
      }
      return error("INTERNAL_ERROR", message, 500);
    }
  });
}
