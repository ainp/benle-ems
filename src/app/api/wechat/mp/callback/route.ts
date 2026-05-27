/**
 * 微信服务号消息回调路由
 * GET: 签名验证（微信服务器配置验证）
 * POST: 接收事件推送（关注/扫码/取消关注）
 */

import { NextRequest, NextResponse } from "next/server";
import { verifySignature, parseWechatXml } from "@/lib/wechat";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { handleScanBind, handleUnsubscribe } from "@/services/wechat-bind.service";

/** GET: 微信服务器验证 — 返回 echostr 纯文本 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const signature = searchParams.get("signature") ?? "";
  const timestamp = searchParams.get("timestamp") ?? "";
  const nonce = searchParams.get("nonce") ?? "";
  const echostr = searchParams.get("echostr") ?? "";

  if (!(await verifySignature(signature, timestamp, nonce))) {
    return new NextResponse("签名验证失败", { status: 403 });
  }

  // 返回纯文本 echostr
  return new NextResponse(echostr, {
    headers: { "Content-Type": "text/plain" },
  });
}

/** POST: 接收微信事件推送（XML 格式） */
export async function POST(request: NextRequest) {
  // 验证签名
  const { searchParams } = request.nextUrl;
  const signature = searchParams.get("signature") ?? "";
  const timestamp = searchParams.get("timestamp") ?? "";
  const nonce = searchParams.get("nonce") ?? "";

  if (!(await verifySignature(signature, timestamp, nonce))) {
    return new NextResponse("签名验证失败", { status: 403 });
  }

  // 解析 XML 事件体
  const xmlBody = await request.text();
  const msg = parseWechatXml(xmlBody);

  const msgType = msg.MsgType;
  const event = msg.Event;
  const openId = msg.FromUserName;

  // 任何内部异常都不可外泄：微信服务器 5 秒内未拿到 "success" 会展示"服务出现故障"
  try {
    // 微信服务器系统级回调，无登录 org 上下文；handleScanBind/handleUnsubscribe 碰 student（RLS 表）。
    // 必须 runWithRlsBypass，否则 M2.6 阶段6 deny 后 updateMany 静默更新 0 条、绑定无声失效。
    await runWithRlsBypass(async () => {
      if (msgType === "event") {
        if (event === "subscribe" && msg.EventKey) {
          // 新关注 + 带参二维码（EventKey 格式: qrscene_bind:{userId}:{ts}）
          console.log(`[微信回调] 新关注绑定: openId=${openId}, key=${msg.EventKey}`);
          const result = await handleScanBind(msg.EventKey, openId);
          console.log(`[微信回调] 绑定结果: ${result.message}`);
        } else if (event === "SCAN" && msg.EventKey) {
          // 已关注用户扫码（EventKey 格式: bind:{userId}:{ts}）
          console.log(`[微信回调] 扫码绑定: openId=${openId}, key=${msg.EventKey}`);
          const result = await handleScanBind(msg.EventKey, openId);
          console.log(`[微信回调] 绑定结果: ${result.message}`);
        } else if (event === "unsubscribe") {
          // 取消关注 → 清除服务号 OpenID
          console.log(`[微信回调] 取消关注: openId=${openId}`);
          await handleUnsubscribe(openId);
        }
      }
    });
  } catch (err) {
    console.error("[微信回调] 处理异常:", err);
  }

  // 微信要求返回 "success" 字符串（5秒内）
  return new NextResponse("success", {
    headers: { "Content-Type": "text/plain" },
  });
}
