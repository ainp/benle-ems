/**
 * 三方支付通道关闭 helper（仅 API route handler 调用）
 *
 * 为何抽到独立文件：
 *   wechat-pay / alipay 用了 Node 内置模块（crypto/fs）。若放在 service 层，
 *   cron / instrumentation 链路会把整个依赖图拉进 Edge candidate，导致 build 失败。
 *   API route handler 是纯 Node runtime，可以安全静态 import。
 *
 * 用法：
 *   const result = await cancelOrder(...);
 *   await closePaymentChannels(result.thirdPartyPaymentsToClose);
 *
 * 失败仅 warn：DB 已是 source of truth，新到的回调被 handleXxxNotify 防御逻辑挡住。
 */

import { closeOrder as closeWechatOrder } from "@/lib/wechat-pay";
import { closeAlipayOrder } from "@/lib/alipay";

export interface ChannelClose {
  no: string;
  payMethod: "wechat" | "alipay";
}

export async function closePaymentChannels(payments: ChannelClose[]): Promise<void> {
  for (const p of payments) {
    try {
      if (p.payMethod === "wechat") {
        await closeWechatOrder(p.no);
      } else {
        await closeAlipayOrder(p.no);
      }
    } catch (e) {
      console.warn(`[closePaymentChannels] 关闭 ${p.payMethod} 订单失败（已忽略）:`, p.no, e);
    }
  }
}
