import { NextRequest, NextResponse } from "next/server";
import { parsePaymentNotify, type NotifyHeaders } from "@/lib/wechat-pay";
import { handleWechatNotify } from "@/services/finance.service";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";

/**
 * POST /api/payments/wechat/notify/[accountId] — 多商户微信支付回调（P1）
 *
 * accountId 用于按路径定位收款商户的密钥（plan_payment_multi_merchant.md §2 解决「密钥定位鸡生蛋」：
 * 微信回调 body 是密文、明文无商户号，无法用统一地址反查 → 下单时下发带 accountId 的 notify_url）。
 * 不经 withAuth：通过「该商户密钥解密成功」+「accountId === payment.payeeAccountId」双重校验确保可信。
 * 旧无参路由 /notify 保留作灰度兜底（走全局商户）。
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    const { accountId } = await params;
    const rawBody = await request.text();

    const headers: NotifyHeaders = {
      "wechatpay-timestamp": request.headers.get("wechatpay-timestamp") || "",
      "wechatpay-nonce": request.headers.get("wechatpay-nonce") || "",
      "wechatpay-signature": request.headers.get("wechatpay-signature") || "",
      "wechatpay-serial": request.headers.get("wechatpay-serial") || "",
    };

    // 按 accountId 定位收款商户的 credentialRef（回调无上下文 → bypass）
    const account = await runWithRlsBypass(() =>
      runScopedTx((tx) => tx.merchantAccount.findUnique({ where: { id: accountId }, select: { credentialRef: true } })),
    );
    if (!account) {
      console.error(`[微信支付回调] 未知收款账户 accountId=${accountId}`);
      return NextResponse.json({ code: "FAIL", message: "未知收款账户" }, { status: 400 });
    }

    // 用该商户密钥验签 + 解密
    const notifyData = parsePaymentNotify(headers, rawBody, account.credentialRef);

    // 推进状态机（handler 内再校验 accountId === payment.payeeAccountId）。
    // 可信系统入口、需跨 org 写目标订单，显式包 runWithRlsBypass（等同 cron / 旧无参路由）。
    await runWithRlsBypass(() => handleWechatNotify(notifyData, accountId));

    return NextResponse.json({ code: "SUCCESS", message: "成功" });
  } catch (e) {
    console.error("[微信支付回调] 处理失败:", e);
    return NextResponse.json(
      { code: "FAIL", message: e instanceof Error ? e.message : "处理失败" },
      { status: 500 },
    );
  }
}
