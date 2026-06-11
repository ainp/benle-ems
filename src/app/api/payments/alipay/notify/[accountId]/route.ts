import { NextRequest, NextResponse } from "next/server";
import { verifyNotifySign, parseNotifyParams } from "@/lib/alipay";
import { handleAlipayNotify } from "@/services/finance-payment.service";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";

/**
 * POST /api/payments/alipay/notify/[accountId] — 多商户支付宝回调（P1）
 *
 * accountId 用于按路径定位收款商户的支付宝公钥验签（与微信对齐，统一多商户回调形态）。
 * 不经 withAuth：通过「该商户公钥验签通过」+「accountId === payment.payeeAccountId」双重校验确保可信。
 * 旧无参路由 /notify 保留作灰度兜底（走全局商户）。
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    const { accountId } = await params;
    const text = await request.text();
    const formData = new URLSearchParams(text);

    const paramsObj: Record<string, string> = {};
    for (const [key, value] of formData.entries()) paramsObj[key] = value;

    // 按 accountId 定位收款商户的 credentialRef（回调无上下文 → bypass）
    const account = await runWithRlsBypass(() =>
      runScopedTx((tx) => tx.merchantAccount.findUnique({ where: { id: accountId }, select: { credentialRef: true } })),
    );
    if (!account) {
      console.error(`[支付宝回调] 未知收款账户 accountId=${accountId}`);
      return new NextResponse("fail", { status: 400 });
    }

    // 用该商户的支付宝公钥验签
    if (!verifyNotifySign(paramsObj, account.credentialRef)) {
      console.error(`[支付宝回调] 签名验证失败 accountId=${accountId}`);
      return new NextResponse("fail", { status: 400 });
    }

    const notifyData = parseNotifyParams(formData);
    // 可信系统入口、需跨 org 写目标订单，显式包 runWithRlsBypass（handler 内再校验 accountId）。
    await runWithRlsBypass(() => handleAlipayNotify(notifyData, accountId));

    return new NextResponse("success", { status: 200 });
  } catch (e) {
    console.error("[支付宝回调] 处理失败:", e);
    return new NextResponse("fail", { status: 500 });
  }
}
