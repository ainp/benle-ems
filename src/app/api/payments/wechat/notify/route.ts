import { NextRequest, NextResponse } from "next/server";
import { parsePaymentNotify, type NotifyHeaders } from "@/lib/wechat-pay";
import { handleWechatNotify } from "@/services/finance.service";

/**
 * POST /api/payments/wechat/notify — 微信支付回调
 * 注意：此路由不经过 withAuth 鉴权，通过解密验证数据可信性
 * 必须读取 raw body 用于验签
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();

    const headers: NotifyHeaders = {
      "wechatpay-timestamp": request.headers.get("wechatpay-timestamp") || "",
      "wechatpay-nonce": request.headers.get("wechatpay-nonce") || "",
      "wechatpay-signature": request.headers.get("wechatpay-signature") || "",
      "wechatpay-serial": request.headers.get("wechatpay-serial") || "",
    };

    // 验签 + 解密
    const notifyData = parsePaymentNotify(headers, rawBody);

    // 处理支付结果
    await handleWechatNotify(notifyData);

    // 微信要求返回 200 + JSON
    return NextResponse.json({ code: "SUCCESS", message: "成功" });
  } catch (e) {
    console.error("[微信支付回调] 处理失败:", e);
    // 返回 500 让微信重试
    return NextResponse.json(
      { code: "FAIL", message: e instanceof Error ? e.message : "处理失败" },
      { status: 500 }
    );
  }
}
