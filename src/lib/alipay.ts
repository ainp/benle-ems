/**
 * 支付宝当面付 API 客户端
 * 使用 RSA2(SHA256WithRSA) 签名，手动实现（避免引入 alipay-sdk 依赖）
 * 支持: 当面付预创建（扫码）、订单查询、退款
 *
 * ⚠️ Dev 环境：外向 API 调用（createPrecreateOrder/queryAlipayOrder/closeAlipayOrder/createAlipayRefund）
 *   全部短路返回 mock 数据，绝不调用真实支付宝网关。
 *   通知签名校验 verifyNotifySign 保留真实逻辑，dev 通过 mock-payment-notify 端点手工触发。
 */

import { createSign, createVerify } from "crypto";
import { isDev } from "@/lib/env";

// ========== 配置 ==========

interface AlipayConfig {
  appId: string;
  privateKey: string;  // 应用私钥（PKCS#8 格式，PEM 头为 PRIVATE KEY）
  publicKey: string;   // 支付宝公钥
  gateway: string;
  notifyUrl: string;
}

let _config: AlipayConfig | null = null;

function getConfig(): AlipayConfig {
  if (_config) return _config;

  const appId = process.env.ALIPAY_APP_ID;
  const privateKey = process.env.ALIPAY_PRIVATE_KEY;
  const publicKey = process.env.ALIPAY_PUBLIC_KEY;
  const notifyUrl = process.env.ALIPAY_NOTIFY_URL || `${process.env.AUTH_URL}/api/payments/alipay/notify`;

  if (!appId || !privateKey || !publicKey) {
    throw new Error(
      "支付宝配置不完整，请检查环境变量: ALIPAY_APP_ID, ALIPAY_PRIVATE_KEY, ALIPAY_PUBLIC_KEY"
    );
  }

  // 自动补齐 PEM 格式
  const formatKey = (key: string, type: "PRIVATE KEY" | "PUBLIC KEY") => {
    const cleaned = key.replace(/\s/g, "");
    // 如果已经有 PEM 头，直接返回（但需修正 PKCS#1 头为 PKCS#8）
    if (cleaned.startsWith("-----")) {
      if (type === "PRIVATE KEY" && key.includes("RSA PRIVATE KEY")) {
        // PKCS#1 → PKCS#8 头替换（支付宝私钥固定为 PKCS#8）
        return key.replace(/RSA PRIVATE KEY/g, "PRIVATE KEY");
      }
      return key;
    }
    const lines = cleaned.match(/.{1,64}/g) || [];
    return `-----BEGIN ${type}-----\n${lines.join("\n")}\n-----END ${type}-----`;
  };

  _config = {
    appId,
    privateKey: formatKey(privateKey, "PRIVATE KEY"),
    publicKey: formatKey(publicKey, "PUBLIC KEY"),
    gateway: "https://openapi.alipay.com/gateway.do",
    notifyUrl,
  };
  return _config;
}

// ========== 签名工具 ==========

/** 对参数进行排序并签名（RSA2-SHA256） */
function signParams(params: Record<string, string>): string {
  const config = getConfig();

  // 1. 按 key 字母排序，拼接为 key=value&key=value
  const sortedStr = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");

  // 2. RSA2-SHA256 签名
  const sign = createSign("RSA-SHA256");
  sign.update(sortedStr, "utf-8");
  return sign.sign(config.privateKey, "base64");
}

/** 验证支付宝异步通知签名 */
export function verifyNotifySign(params: Record<string, string>): boolean {
  const config = getConfig();
  const sign = params.sign;
  const signType = params.sign_type;
  if (!sign || signType !== "RSA2") return false;

  // 去掉 sign 和 sign_type 后排序拼接
  const sortedStr = Object.keys(params)
    .filter((k) => k !== "sign" && k !== "sign_type" && params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");

  const verify = createVerify("RSA-SHA256");
  verify.update(sortedStr, "utf-8");
  return verify.verify(config.publicKey, sign, "base64");
}

/** 发起支付宝 API 请求 */
async function alipayRequest<T = unknown>(
  method: string,
  bizContent: Record<string, unknown>
): Promise<T> {
  const config = getConfig();

  const params: Record<string, string> = {
    app_id: config.appId,
    method,
    format: "JSON",
    charset: "utf-8",
    sign_type: "RSA2",
    timestamp: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" }).replace("T", " "),
    version: "1.0",
    notify_url: config.notifyUrl,
    biz_content: JSON.stringify(bizContent),
  };

  // 签名
  params.sign = signParams(params);

  // 发起请求
  const body = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");

  const res = await fetch(config.gateway, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body,
  });

  const text = await res.text();
  const json = JSON.parse(text);

  // 支付宝响应格式: { "alipay_xxx_response": { code, msg, ... }, "sign": "..." }
  const responseKey = method.replace(/\./g, "_") + "_response";
  const data = json[responseKey];

  if (!data || data.code !== "10000") {
    const errMsg = data?.sub_msg || data?.msg || "支付宝接口调用失败";
    console.error("[支付宝] API 错误:", method, data);
    throw new Error(errMsg);
  }

  return data as T;
}

// ========== 当面付预创建（生成二维码） ==========

interface PrecreateParams {
  outTradeNo: string;       // 商户订单号
  subject: string;          // 商品标题
  totalAmount: string;      // 金额（元，精确到分，如 "88.88"）
}

interface PrecreateResult {
  out_trade_no: string;
  qr_code: string;          // 二维码内容（URL）
}

/** 当面付预创建订单，返回 qr_code 供前端生成二维码 */
export async function createPrecreateOrder(params: PrecreateParams): Promise<string> {
  if (isDev) {
    console.log(`[alipay MOCK dev] createPrecreateOrder out_trade_no=${params.outTradeNo} amount=¥${params.totalAmount}`);
    return `MOCK_ALIPAY_QRCODE_DEV_${params.outTradeNo}`;
  }
  const result = await alipayRequest<PrecreateResult>("alipay.trade.precreate", {
    out_trade_no: params.outTradeNo,
    subject: params.subject,
    total_amount: params.totalAmount,
  });

  return result.qr_code;
}

// ========== 订单查询 ==========

interface QueryResult {
  trade_status: "WAIT_BUYER_PAY" | "TRADE_CLOSED" | "TRADE_SUCCESS" | "TRADE_FINISHED";
  out_trade_no: string;
  trade_no: string;       // 支付宝交易号
  total_amount: string;
  buyer_logon_id?: string;
}

/** 查询支付宝订单状态 */
export async function queryAlipayOrder(outTradeNo: string): Promise<QueryResult> {
  if (isDev) {
    console.log(`[alipay MOCK dev] queryAlipayOrder ${outTradeNo} → WAIT_BUYER_PAY（dev 不会真实成功）`);
    return {
      trade_status: "WAIT_BUYER_PAY",
      out_trade_no: outTradeNo,
      trade_no: `MOCK_ALIPAY_TRADE_${outTradeNo}`,
      total_amount: "0.00",
    };
  }
  return alipayRequest<QueryResult>("alipay.trade.query", {
    out_trade_no: outTradeNo,
  });
}

// ========== 关闭订单 ==========

/**
 * 关闭支付宝订单（取消未支付订单时调用）
 * - 已支付/已结束的订单调 close 会返回错误码（业务上忽略即可）
 * - 用法：cancelOrder 时 best-effort 关闭，避免用户继续扫码成功后回调到达
 */
export async function closeAlipayOrder(outTradeNo: string): Promise<void> {
  if (isDev) {
    console.log(`[alipay MOCK dev] closeAlipayOrder ${outTradeNo} → no-op`);
    return;
  }
  await alipayRequest("alipay.trade.close", {
    out_trade_no: outTradeNo,
  });
}

// ========== 退款 ==========

interface RefundParams {
  outTradeNo: string;
  refundAmount: string;   // 退款金额（元）
  outRequestNo: string;   // 退款请求号（唯一）
  refundReason?: string;
}

interface RefundResult {
  trade_no: string;
  out_trade_no: string;
  refund_fee: string;
  fund_change: string;    // "Y" 表示资金变动
}

/** 申请退款 */
export async function createAlipayRefund(params: RefundParams): Promise<RefundResult> {
  if (isDev) {
    console.log(`[alipay MOCK dev] createAlipayRefund out_request_no=${params.outRequestNo} amount=¥${params.refundAmount}`);
    return {
      trade_no: `MOCK_ALIPAY_TRADE_${params.outTradeNo}`,
      out_trade_no: params.outTradeNo,
      refund_fee: params.refundAmount,
      fund_change: "Y",
    };
  }
  return alipayRequest<RefundResult>("alipay.trade.refund", {
    out_trade_no: params.outTradeNo,
    refund_amount: params.refundAmount,
    out_request_no: params.outRequestNo,
    refund_reason: params.refundReason,
  });
}

// ========== 异步通知数据解析 ==========

export interface AlipayNotifyData {
  notify_type: string;
  notify_id: string;
  notify_time: string;
  trade_no: string;           // 支付宝交易号
  out_trade_no: string;       // 商户订单号
  trade_status: string;       // TRADE_SUCCESS | TRADE_FINISHED
  total_amount: string;       // 订单金额
  buyer_id?: string;
  buyer_logon_id?: string;
  gmt_payment?: string;       // 支付时间
  passback_params?: string;   // 回传参数
}

/** 解析异步通知表单数据为对象 */
export function parseNotifyParams(formData: URLSearchParams): AlipayNotifyData {
  const params: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    params[key] = value;
  }
  return params as unknown as AlipayNotifyData;
}

// ========== 工具函数 ==========

/** 金额：分 → 元字符串（保留2位小数） */
export function fenToYuan(fen: number): string {
  return (fen / 100).toFixed(2);
}
