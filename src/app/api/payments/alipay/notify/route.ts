import { NextRequest, NextResponse } from "next/server";
import { verifyNotifySign, parseNotifyParams } from "@/lib/alipay";
import { handleAlipayNotify } from "@/services/finance-payment.service";

/**
 * POST /api/payments/alipay/notify
 * 支付宝异步通知回调（无需鉴权，通过签名验证安全性）
 * 支付宝要求返回纯文本 "success" 表示处理成功
 */
export async function POST(request: NextRequest) {
  try {
    const text = await request.text();
    const formData = new URLSearchParams(text);

    // 将 formData 转为普通对象用于验签
    const params: Record<string, string> = {};
    for (const [key, value] of formData.entries()) {
      params[key] = value;
    }

    // 验证签名
    if (!verifyNotifySign(params)) {
      console.error("[支付宝回调] 签名验证失败");
      return new NextResponse("fail", { status: 400 });
    }

    const notifyData = parseNotifyParams(formData);
    await handleAlipayNotify(notifyData);

    // 支付宝要求返回 "success" 纯文本
    return new NextResponse("success", { status: 200 });
  } catch (e) {
    console.error("[支付宝回调] 处理失败:", e);
    // 返回非 success，支付宝会重试
    return new NextResponse("fail", { status: 500 });
  }
}
