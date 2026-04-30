import { NextRequest, NextResponse } from "next/server";
import { signPrivateUrl } from "@/lib/qiniu";

/**
 * GET /api/file/{...key} — 私有 Bucket 文件代理
 *
 * 服务端签名七牛 URL → fetch 文件内容 → 直接返回给浏览器。
 * 文件从 'self' 域名返回，完全避免 CSP 跨域问题。
 *
 * 安全性：文件 key 为 16 位随机 hex，不可枚举。
 * 性能：响应带 Cache-Control，浏览器缓存 1 小时。
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ key: string[] }> },
) {
  const { key: keySegments } = await params;
  const key = keySegments.join("/");

  if (!key) {
    return NextResponse.json({ error: "缺少文件路径" }, { status: 400 });
  }

  try {
    const signedUrl = signPrivateUrl(key, 3600);

    // 从七牛获取文件内容
    const upstream = await fetch(signedUrl);
    if (!upstream.ok) {
      return NextResponse.json(
        { error: `文件获取失败 (${upstream.status})` },
        { status: upstream.status },
      );
    }

    // 透传文件内容 + 原始 Content-Type
    return new NextResponse(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") || "application/octet-stream",
        "Content-Length": upstream.headers.get("Content-Length") || "",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "文件访问失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
