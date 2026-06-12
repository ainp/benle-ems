import { NextRequest, NextResponse } from "next/server";
import { verifyQiniuCallback, QINIU_CALLBACK_URL } from "@/lib/qiniu";

/**
 * POST /api/upload/callback — 七牛云上传回调（可选）
 *
 * 七牛云上传完成后可回调此端点。目前主要用于日志记录。
 * 如果不配置 callbackUrl，客户端通过 returnBody 直接获取上传结果。
 *
 * 安全（P3-5）：此端点无 withAuth（七牛服务器无 session），改用七牛回调验签——
 * 用 AK/SK 校验 Authorization 头（QBox 签名），拒绝任意伪造的 POST 污染日志/触发副作用。
 */
export async function POST(request: NextRequest) {
  try {
    // 验签需要原始 body 字符串 + 回调 URL + Authorization 头。
    // requestURI 优先用 env 固定公网 URL（与七牛签名端的 callbackUrl 同一来源），未配置回退 nextUrl.href。
    // 注：七牛 QBox 回调验签只签 path+query(+body)，host/scheme 不参与（已实测），故反代 host 漂移
    // 本身不破坏验签；固定 URL 主要消除 query/路由前缀漂移的边界风险，并让回调地址单一可控。
    const rawBody = await request.text();
    const contentType = request.headers.get("Content-Type") || "application/json";
    const requestURI = QINIU_CALLBACK_URL || request.nextUrl.href;
    const ok = verifyQiniuCallback(
      requestURI,
      rawBody,
      request.headers.get("Authorization"),
      contentType.split(";")[0].trim(),
    );
    if (!ok) {
      console.warn("[qiniu-callback] 验签失败，拒绝");
      return NextResponse.json({ success: false, error: "invalid callback signature" }, { status: 401 });
    }

    console.log("[qiniu-callback]", rawBody);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false }, { status: 400 });
  }
}
