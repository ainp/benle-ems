/**
 * W1 PDF skeleton 烟测路由（**临时路由，W6 周报模板落地时删除**）。
 *
 * GET /api/admin/pdf-smoke — 仅 super_admin（通过 settings:write 收紧），
 * 触发 renderHelloPdf() 返回一个写着 "EMS PDF 渲染基础设施已就绪" 的 PDF。
 *
 * 验收：浏览器登录 super_admin → 直接访问该 URL → 浏览器内联预览 PDF。
 */

import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { renderHelloPdf } from "@/services/pdf-render.service";

async function handleGet(_req: NextRequest, ctx: AuthContext) {
  if (!ctx.isSuperAdmin) {
    return NextResponse.json({ success: false, error: "FORBIDDEN", message: "仅 super_admin 可触发烟测" }, { status: 403 });
  }
  try {
    const pdf = await renderHelloPdf();
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="ems-pdf-smoke.pdf"',
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "PDF 渲染失败";
    return NextResponse.json({ success: false, error: "PDF_RENDER_FAILED", message }, { status: 500 });
  }
}

export const GET = withAuth(handleGet, { permission: "settings:write" });
