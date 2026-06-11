/**
 * 微信支付 v3 API 客户端
 * 使用 node:crypto 手动实现签名/验签/解密，避免引入额外依赖
 * 支持: Native 支付（扫码）、退款、订单查询
 *
 * 【P1 多商户化】getConfig(credentialRef?) 支持按校区收款账户取凭证：
 *   - credentialRef 提供（= 校区拼音，如 "ZHUHAI"）→ 读 MERCHANT_{ref}_WECHAT_*（路线 A：sops 不进库）
 *   - 不提供 → fallback 全局 WECHAT_PAY_* / WECHAT_APP_*（灰度：payeeAccountId=null 走老路）
 *   下单的 notify_url 由调用方动态传入（带 accountId，供多商户回调按路径定位密钥）。
 *
 * ⚠️ Dev 环境：外向 API 调用（createNativeOrder/queryOrderByOutTradeNo/createRefundOrder/closeOrder）
 *   全部短路返回 mock 数据，绝不调用真实微信支付平台（防止误扣款）。
 *   回调解析函数（parsePaymentNotify/decryptNotifyResource）保留真实逻辑，dev 通过 mock-payment-notify
 *   端点手工触发"已支付"事件来推进状态机。
 */

import { createSign, createDecipheriv, createHash, randomUUID } from "crypto";
import { readFileSync } from "fs";
import { isDev } from "@/lib/env";

// ========== 配置 ==========

interface WechatPayConfig {
  mchId: string;
  apiKeyV3: string;
  serialNo: string;
  privateKey: string; // PEM 格式私钥内容
  appId: string;
  notifyUrl: string;
}

// per-credentialRef 配置缓存（全局 fallback 用 "__global__" 键）
const _configCache = new Map<string, WechatPayConfig>();

/**
 * 读取微信支付配置。
 * @param credentialRef 校区收款账户引用（校区拼音，如 "ZHUHAI"）；不传则读全局 env（灰度兼容）。
 */
function getConfig(credentialRef?: string | null): WechatPayConfig {
  const cacheKey = credentialRef || "__global__";
  const cached = _configCache.get(cacheKey);
  if (cached) return cached;

  let mchId: string | undefined;
  let apiKeyV3: string | undefined;
  let serialNo: string | undefined;
  let keyPath: string | undefined;
  let appId: string | undefined;
  let notifyUrl: string | undefined;

  if (credentialRef) {
    // 路线 A：MERCHANT_{校区拼音}_WECHAT_*（sops 加密 env，私钥不进库）
    const p = `MERCHANT_${credentialRef}_WECHAT_`;
    mchId = process.env[`${p}MCH_ID`];
    apiKeyV3 = process.env[`${p}API_KEY_V3`];
    serialNo = process.env[`${p}SERIAL_NO`];
    keyPath = process.env[`${p}PRIVATE_KEY_PATH`];
    appId = process.env[`${p}APP_ID`];
    notifyUrl = process.env[`${p}NOTIFY_URL`]; // 可选：通常由下单时动态传 accountId notifyUrl 覆盖
  } else {
    // 全局 fallback（灰度：payeeAccountId=null 仍走单商户老路）
    mchId = process.env.WECHAT_PAY_MCH_ID;
    apiKeyV3 = process.env.WECHAT_PAY_API_KEY_V3;
    serialNo = process.env.WECHAT_PAY_SERIAL_NO;
    keyPath = process.env.WECHAT_PAY_PRIVATE_KEY_PATH;
    appId = process.env.WECHAT_APP_ID;
    notifyUrl = process.env.WECHAT_PAY_NOTIFY_URL;
  }

  // ref 模式不强制 notifyUrl（下单时动态传带 accountId 的 URL）；全局模式必须有（老路下单依赖它）
  if (!mchId || !apiKeyV3 || !serialNo || !keyPath || !appId || (!credentialRef && !notifyUrl)) {
    const scope = credentialRef
      ? `商户 ${credentialRef}（MERCHANT_${credentialRef}_WECHAT_*）`
      : "全局（WECHAT_PAY_* / WECHAT_APP_ID / WECHAT_PAY_NOTIFY_URL）";
    throw new Error(`微信支付配置不完整：${scope} 缺少必填项（MCH_ID/API_KEY_V3/SERIAL_NO/PRIVATE_KEY_PATH/APP_ID）`);
  }

  let privateKey: string;
  try {
    privateKey = readFileSync(keyPath, "utf-8");
  } catch {
    throw new Error(`读取微信支付私钥失败: ${keyPath}`);
  }

  const config: WechatPayConfig = { mchId, apiKeyV3, serialNo, privateKey, appId, notifyUrl: notifyUrl || "" };
  _configCache.set(cacheKey, config);
  return config;
}

// ========== 签名工具 ==========

/** 生成 v3 请求签名（SHA256-RSA2048） */
function buildAuthorization(method: string, url: string, body: string, credentialRef?: string | null): string {
  const config = getConfig(credentialRef);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonceStr = randomUUID().replace(/-/g, "");

  // 签名串: 请求方法\n请求URL\n时间戳\n随机串\n请求体\n
  const message = `${method}\n${url}\n${timestamp}\n${nonceStr}\n${body}\n`;
  const sign = createSign("RSA-SHA256");
  sign.update(message);
  const signature = sign.sign(config.privateKey, "base64");

  return `WECHATPAY2-SHA256-RSA2048 mchid="${config.mchId}",nonce_str="${nonceStr}",signature="${signature}",timestamp="${timestamp}",serial_no="${config.serialNo}"`;
}

/** 发起微信支付 v3 API 请求 */
async function wechatPayRequest<T = unknown>(
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
  credentialRef?: string | null
): Promise<T> {
  const bodyStr = body ? JSON.stringify(body) : "";
  const authorization = buildAuthorization(method, path, bodyStr, credentialRef);

  const url = `https://api.mch.weixin.qq.com${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: method === "POST" ? bodyStr : undefined,
  });

  const text = await res.text();

  if (!res.ok) {
    console.error("[微信支付] API 错误:", res.status, text);
    let errMsg = `微信支付 API 错误 (${res.status})`;
    try {
      const err = JSON.parse(text);
      errMsg = err.message || errMsg;
    } catch { /* 忽略解析失败 */ }
    throw new Error(errMsg);
  }

  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

// ========== Native 支付（扫码） ==========

interface NativeOrderParams {
  outTradeNo: string;       // 商户订单号
  description: string;      // 商品描述
  totalAmount: number;       // 金额（分）
  attach?: string;          // 附加数据
}

interface NativeOrderResult {
  code_url: string;         // 二维码链接
}

/**
 * 创建 Native 支付订单，返回 code_url 供前端生成二维码
 * @param opts.credentialRef 校区收款账户引用（不传走全局）
 * @param opts.notifyUrl 动态回调地址（多商户：带 accountId，供回调按路径定位密钥）
 */
export async function createNativeOrder(
  params: NativeOrderParams,
  opts?: { credentialRef?: string | null; notifyUrl?: string }
): Promise<string> {
  if (isDev) {
    console.log(`[wechat-pay MOCK dev] createNativeOrder out_trade_no=${params.outTradeNo} amount=¥${(params.totalAmount / 100).toFixed(2)} ref=${opts?.credentialRef ?? "global"}`);
    return `MOCK_QRCODE_DEV_${params.outTradeNo}`;
  }
  const config = getConfig(opts?.credentialRef);
  const notifyUrl = opts?.notifyUrl ?? config.notifyUrl;

  const result = await wechatPayRequest<NativeOrderResult>("POST", "/v3/pay/transactions/native", {
    appid: config.appId,
    mchid: config.mchId,
    description: params.description,
    out_trade_no: params.outTradeNo,
    notify_url: notifyUrl,
    amount: {
      total: params.totalAmount,
      currency: "CNY",
    },
    attach: params.attach,
  }, opts?.credentialRef);

  return result.code_url;
}

// ========== 订单查询 ==========

interface QueryOrderResult {
  trade_state: "SUCCESS" | "REFUND" | "NOTPAY" | "CLOSED" | "REVOKED" | "USERPAYING" | "PAYERROR";
  trade_state_desc: string;
  transaction_id?: string;
  out_trade_no: string;
  success_time?: string;
  amount: { total: number; payer_total: number };
  payer?: { openid: string };
}

/** 通过商户订单号查询支付状态 */
export async function queryOrderByOutTradeNo(outTradeNo: string, credentialRef?: string | null): Promise<QueryOrderResult> {
  if (isDev) {
    console.log(`[wechat-pay MOCK dev] queryOrderByOutTradeNo ${outTradeNo} → NOTPAY（dev 不会真实成功）`);
    return {
      trade_state: "NOTPAY",
      trade_state_desc: "MOCK dev: 未支付",
      out_trade_no: outTradeNo,
      amount: { total: 0, payer_total: 0 },
    };
  }
  const config = getConfig(credentialRef);
  const path = `/v3/pay/transactions/out-trade-no/${outTradeNo}?mchid=${config.mchId}`;
  return wechatPayRequest<QueryOrderResult>("GET", path, undefined, credentialRef);
}

// ========== 退款 ==========

interface RefundParams {
  outTradeNo: string;       // 原商户订单号
  outRefundNo: string;      // 商户退款单号
  totalAmount: number;      // 原订单金额（分）
  refundAmount: number;     // 退款金额（分）
  reason?: string;
}

interface RefundResult {
  refund_id: string;
  out_refund_no: string;
  status: "SUCCESS" | "CLOSED" | "PROCESSING" | "ABNORMAL";
}

/** 申请退款（credentialRef 须为原支付的收款商户，确保退到同一商户账户） */
export async function createRefundOrder(params: RefundParams, credentialRef?: string | null): Promise<RefundResult> {
  if (isDev) {
    console.log(`[wechat-pay MOCK dev] createRefundOrder out_refund_no=${params.outRefundNo} amount=¥${(params.refundAmount / 100).toFixed(2)}`);
    return {
      refund_id: `MOCK_REFUND_DEV_${params.outRefundNo}`,
      out_refund_no: params.outRefundNo,
      status: "SUCCESS",
    };
  }
  return wechatPayRequest<RefundResult>("POST", "/v3/refund/domestic/refunds", {
    out_trade_no: params.outTradeNo,
    out_refund_no: params.outRefundNo,
    reason: params.reason,
    amount: {
      refund: params.refundAmount,
      total: params.totalAmount,
      currency: "CNY",
    },
  }, credentialRef);
}

// ========== 回调验签 + 解密 ==========

export interface NotifyHeaders {
  "wechatpay-timestamp": string;
  "wechatpay-nonce": string;
  "wechatpay-signature": string;
  "wechatpay-serial": string;
}

interface NotifyResource {
  algorithm: string;
  ciphertext: string;
  associated_data: string;
  nonce: string;
  original_type: string;
}

interface NotifyBody {
  id: string;
  create_time: string;
  event_type: string;
  resource_type: string;
  resource: NotifyResource;
}

export interface DecryptedPaymentNotify {
  mchid: string;
  appid: string;
  out_trade_no: string;
  transaction_id: string;
  trade_type: string;
  trade_state: string;
  trade_state_desc: string;
  bank_type: string;
  attach?: string;
  success_time: string;
  payer: { openid: string };
  amount: { total: number; payer_total: number; currency: string };
}

/**
 * 验证回调签名（简化版：不拉取平台证书，仅校验数据完整性）
 * 生产环境应定期拉取平台证书并用其验签
 * 当前采用：解密成功 + 商户号匹配 = 可信
 */
export function verifyNotifyBasic(headers: NotifyHeaders, _body: string): boolean {
  // 基本校验：必须有签名头
  return !!(
    headers["wechatpay-timestamp"] &&
    headers["wechatpay-nonce"] &&
    headers["wechatpay-signature"] &&
    headers["wechatpay-serial"]
  );
}

/** AEAD_AES_256_GCM 解密回调资源数据（credentialRef 指定收款商户的 apiKeyV3） */
export function decryptNotifyResource(resource: NotifyResource, credentialRef?: string | null): DecryptedPaymentNotify {
  const config = getConfig(credentialRef);

  if (resource.algorithm !== "AEAD_AES_256_GCM") {
    throw new Error(`不支持的加密算法: ${resource.algorithm}`);
  }

  const ciphertext = Buffer.from(resource.ciphertext, "base64");
  // 后16字节是 authTag
  const authTag = ciphertext.subarray(ciphertext.length - 16);
  const data = ciphertext.subarray(0, ciphertext.length - 16);

  const key = Buffer.from(config.apiKeyV3, "utf-8");
  const nonce = Buffer.from(resource.nonce, "utf-8");
  const aad = Buffer.from(resource.associated_data || "", "utf-8");

  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(authTag);
  decipher.setAAD(aad);

  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(decrypted.toString("utf-8"));
}

/**
 * 处理微信支付回调的完整流程：验签 + 解密
 * @param credentialRef 收款商户引用（多商户回调由路由 [accountId] 解析出账户后传入；不传走全局）
 * 返回解密后的支付结果，或抛出错误
 */
export function parsePaymentNotify(
  headers: NotifyHeaders,
  rawBody: string,
  credentialRef?: string | null
): DecryptedPaymentNotify {
  // 基本头部校验
  if (!verifyNotifyBasic(headers, rawBody)) {
    throw new Error("回调签名头缺失");
  }

  const body: NotifyBody = JSON.parse(rawBody);

  if (body.event_type !== "TRANSACTION.SUCCESS") {
    throw new Error(`非支付成功事件: ${body.event_type}`);
  }

  // 解密资源数据（用指定商户的 apiKeyV3）
  const result = decryptNotifyResource(body.resource, credentialRef);

  // 校验商户号
  const config = getConfig(credentialRef);
  if (result.mchid !== config.mchId) {
    throw new Error(`商户号不匹配: ${result.mchid}`);
  }

  return result;
}

// ========== 关闭订单 ==========

/** 关闭未支付的订单 */
export async function closeOrder(outTradeNo: string, credentialRef?: string | null): Promise<void> {
  if (isDev) {
    console.log(`[wechat-pay MOCK dev] closeOrder ${outTradeNo} → no-op`);
    return;
  }
  const config = getConfig(credentialRef);
  await wechatPayRequest("POST", `/v3/pay/transactions/out-trade-no/${outTradeNo}/close`, {
    mchid: config.mchId,
  }, credentialRef);
}

// ========== 工具函数 ==========

/** 金额：元 → 分（避免浮点精度问题） */
export function yuanToFen(yuan: number): number {
  return Math.round(yuan * 100);
}

/** 生成支付用的商户订单号（PAY + 时间戳 + 随机数） */
export function generateOutTradeNo(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).substring(2, 8);
  return `PAY${ts}${rand}`.toUpperCase();
}

/** SHA256 哈希（用于去重等场景） */
export function sha256(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}
