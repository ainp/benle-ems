import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { forbidden, notFound, serverError } from "@/lib/api-response";
import { withOrgScope } from "@/lib/org-scope";
import { checkOrderAccess } from "@/lib/order-access";
import { renderAgreementPdfBuffer } from "@/services/agreement-pdf.service";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * 按需生成合同 PDF（每次现生成，不落盘、不存 pdfUrl）。
 * 迁移合同与新签合同统一走此入口；迁移合同由 formDataJson 还原旧版视觉。
 */
async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const ag = await prisma.agreement.findUnique({
      where: { id },
      select: { id: true, agreementNo: true, orderId: true },
    });
    if (!ag) return notFound("合同不存在");

    // 行级可见性必须 == 订单详情（合同 PDF 含学生/家长身份证、电话、地址、签名等敏感快照，绝不可更宽）：
    //   ① org 级 withOrgScope（加盟租户隔离）② campus/sales/teacher 级 checkOrderAccess（与 orders/[id] 同一来源）
    const order = await prisma.order.findFirst({
      where: withOrgScope({ id: ag.orderId, deletedAt: null }, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }),
      select: { campusId: true, sellerId: true },
    });
    if (!order) return notFound("合同不存在"); // org 不可见 → 当作不存在，不泄露存在性
    const denied = checkOrderAccess(order, ctx);
    if (denied) return forbidden(denied);

    const pdf = await renderAgreementPdfBuffer(id);
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${ag.agreementNo}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return serverError(e, "合同 PDF 生成失败");
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
