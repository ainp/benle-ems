import { NextRequest, NextResponse } from "next/server";

/**
 * POST /api/upload/callback — 七牛云上传回调（可选）
 *
 * 七牛云上传完成后可以回调此端点。目前主要用于日志记录。
 * 如果不配置 callbackUrl，客户端通过 returnBody 直接获取上传结果。
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    console.log("[qiniu-callback]", JSON.stringify(body));

    // 返回 200 告诉七牛回调成功
    return NextResponse.json({ success: true, data: body });
  } catch {
    return NextResponse.json({ success: false }, { status: 400 });
  }
}
