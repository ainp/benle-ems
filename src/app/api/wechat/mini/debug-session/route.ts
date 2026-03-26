/**
 * 诊断端点 — 直接测试 code2Session（仅开发环境可用）
 * POST { code } → 返回微信 API 的原始响应
 */

import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  // 仅开发环境可用
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "仅开发环境可用" }, { status: 403 });
  }

  const body = await request.json();
  const { code } = body;

  if (!code) {
    return NextResponse.json({ error: "缺少 code 参数" });
  }

  const appId = process.env.WECHAT_MINI_APP_ID;
  const secret = process.env.WECHAT_MINI_APP_SECRET;

  const info = {
    appId,
    secretPrefix: secret ? secret.substring(0, 6) + "..." : "未配置",
    codeReceived: code,
    codeLength: code.length,
  };

  const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${appId}&secret=${secret}&js_code=${code}&grant_type=authorization_code`;

  try {
    const res = await fetch(url);
    const data = await res.json();

    console.log("[debug-session] 请求信息:", JSON.stringify(info));
    console.log("[debug-session] 微信 API 响应:", JSON.stringify(data));

    return NextResponse.json({
      info,
      wechatResponse: data,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ info, error: msg });
  }
}
