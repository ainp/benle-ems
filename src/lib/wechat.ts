/**
 * 微信基础库 — 服务号 + 小程序 API 封装
 * 使用 fetch 直接调用微信 API，access_token 内存缓存（7200s，提前300s刷新）
 */

// ========== access_token 缓存 ==========

interface TokenCache {
  token: string;
  expiresAt: number; // 毫秒时间戳
}

let mpTokenCache: TokenCache | null = null;
let miniTokenCache: TokenCache | null = null;

/** 获取服务号 access_token（带内存缓存） */
export async function getMpAccessToken(): Promise<string> {
  if (mpTokenCache && Date.now() < mpTokenCache.expiresAt - 300_000) {
    return mpTokenCache.token;
  }

  const appId = process.env.WECHAT_APP_ID;
  const secret = process.env.WECHAT_APP_SECRET;
  if (!appId || !secret) throw new Error("缺少 WECHAT_APP_ID / WECHAT_APP_SECRET 配置");

  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${appId}&secret=${secret}`;
  const res = await fetch(url);
  const data = await res.json();

  if (data.errcode) {
    throw new Error(`获取服务号 access_token 失败: ${data.errcode} ${data.errmsg}`);
  }

  mpTokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return mpTokenCache.token;
}

/** 获取小程序 access_token（带内存缓存） */
export async function getMiniAccessToken(): Promise<string> {
  if (miniTokenCache && Date.now() < miniTokenCache.expiresAt - 300_000) {
    return miniTokenCache.token;
  }

  const appId = process.env.WECHAT_MINI_APP_ID;
  const secret = process.env.WECHAT_MINI_APP_SECRET;
  if (!appId || !secret) throw new Error("缺少 WECHAT_MINI_APP_ID / WECHAT_MINI_APP_SECRET 配置");

  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${appId}&secret=${secret}`;
  const res = await fetch(url);
  const data = await res.json();

  if (data.errcode) {
    throw new Error(`获取小程序 access_token 失败: ${data.errcode} ${data.errmsg}`);
  }

  miniTokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return miniTokenCache.token;
}

// ========== 模板消息 ==========

export interface TemplateMessageData {
  [key: string]: { value: string; color?: string };
}

interface MiniProgramLink {
  appid: string;
  pagepath: string;
}

interface SendTemplateResult {
  errcode: number;
  errmsg: string;
  msgid: number;
}

/** 发送服务号模板消息（旧版 keyword 格式） */
export async function sendTemplateMessage(
  openId: string,
  templateId: string,
  data: TemplateMessageData,
  miniprogram?: MiniProgramLink
): Promise<SendTemplateResult> {
  const token = await getMpAccessToken();
  const url = `https://api.weixin.qq.com/cgi-bin/message/template/send?access_token=${token}`;

  const body: Record<string, unknown> = {
    touser: openId,
    template_id: templateId,
    data,
  };
  if (miniprogram) body.miniprogram = miniprogram;

  console.log("[微信模板消息] 发送请求:", JSON.stringify(body));
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  console.log("[微信模板消息] 响应:", JSON.stringify(result));
  return result;
}

/** 发送服务号订阅通知（新版 thing/const/time 格式） */
export async function sendSubscribeMessage(
  openId: string,
  templateId: string,
  data: TemplateMessageData,
  miniprogram?: MiniProgramLink
): Promise<SendTemplateResult> {
  const token = await getMpAccessToken();
  const url = `https://api.weixin.qq.com/cgi-bin/message/subscribe/bizsend?access_token=${token}`;

  const body: Record<string, unknown> = {
    touser: openId,
    template_id: templateId,
    page: miniprogram ? `${miniprogram.pagepath}` : undefined,
    miniprogram: miniprogram ? { appid: miniprogram.appid } : undefined,
    data,
  };

  console.log("[微信订阅通知] 发送请求:", JSON.stringify(body));
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  console.log("[微信订阅通知] 响应:", JSON.stringify(result));
  return result;
}

// ========== 带参二维码 ==========

interface QrCodeResult {
  ticket: string;
  expire_seconds: number;
  url: string;
}

/** 创建带参临时二维码（最长30天） */
export async function createTempQrCode(
  sceneStr: string,
  expireSeconds = 2592000 // 30天
): Promise<QrCodeResult> {
  const token = await getMpAccessToken();
  const url = `https://api.weixin.qq.com/cgi-bin/qrcode/create?access_token=${token}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      expire_seconds: expireSeconds,
      action_name: "QR_STR_SCENE",
      action_info: { scene: { scene_str: sceneStr } },
    }),
  });
  const data = await res.json();

  if (data.errcode) {
    throw new Error(`创建二维码失败: ${data.errcode} ${data.errmsg}`);
  }
  return data;
}

/** 根据 ticket 获取二维码图片 URL */
export function getQrCodeUrl(ticket: string): string {
  return `https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=${encodeURIComponent(ticket)}`;
}

// ========== 小程序 code2Session ==========

interface Code2SessionResult {
  openid: string;
  session_key: string;
  unionid?: string;
  errcode?: number;
  errmsg?: string;
}

/** 小程序 code 换取 openid + unionid */
export async function code2Session(code: string): Promise<Code2SessionResult> {
  const appId = process.env.WECHAT_MINI_APP_ID;
  const secret = process.env.WECHAT_MINI_APP_SECRET;
  if (!appId || !secret) throw new Error("缺少 WECHAT_MINI_APP_ID / WECHAT_MINI_APP_SECRET 配置");

  const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${appId}&secret=${secret}&js_code=${code}&grant_type=authorization_code`;
  const res = await fetch(url);
  const data = await res.json();

  if (data.errcode) {
    throw new Error(`code2Session 失败: ${data.errcode} ${data.errmsg}`);
  }
  return data;
}

// ========== 签名验证 ==========
// 用动态 import("crypto") 避免 instrumentation 链路被 webpack 静态分析时报
// "Module not found: Can't resolve 'crypto'"（top-level import 触发该错误）

/** 验证微信消息签名（异步：内部 dynamic import crypto） */
export async function verifySignature(
  signature: string,
  timestamp: string,
  nonce: string
): Promise<boolean> {
  const token = process.env.WECHAT_TOKEN;
  if (!token) throw new Error("缺少 WECHAT_TOKEN 配置");

  const { createHash } = await import(/* webpackIgnore: true */ "crypto");
  const arr = [token, timestamp, nonce].sort();
  const hash = createHash("sha1").update(arr.join("")).digest("hex");
  return hash === signature;
}

// ========== XML 解析（简易正则） ==========

/** 从微信事件推送 XML 中提取字段值（固定结构，无需引入依赖） */
export function parseWechatXml(xml: string): Record<string, string> {
  const result: Record<string, string> = {};
  const regex = /<(\w+?)><!\[CDATA\[(.*?)\]\]><\/\1>/g;
  let match;
  while ((match = regex.exec(xml)) !== null) {
    result[match[1]] = match[2];
  }
  // 处理无 CDATA 的数字字段（如 CreateTime）
  const numRegex = /<(\w+?)>(\d+)<\/\1>/g;
  while ((match = numRegex.exec(xml)) !== null) {
    result[match[1]] = match[2];
  }
  return result;
}
