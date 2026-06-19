import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { forbidden, notFound, serverError } from "@/lib/api-response";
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
      select: { id: true, organizationId: true, agreementNo: true },
    });
    if (!ag) return notFound("合同不存在");

    // 行级可见性：非全局用户（加盟受限）必须在其可见 Organization 内
    if (!ctx.orgScopeAll && (!ag.organizationId || !ctx.orgIds.includes(ag.organizationId))) {
      return forbidden("无权查看该合同");
    }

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
