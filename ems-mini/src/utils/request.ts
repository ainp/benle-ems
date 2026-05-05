/**
 * 网络请求封装 — 自动带 token + 统一错误处理
 */

import Taro from "@tarojs/taro";
import { getToken, clearToken } from "./auth";

// API 基础地址（生产环境）
// 开发本地切回 Cloudflare Tunnel 域名 https://ems-dev-claude.ben-le.net 时手动改
const BASE_URL = "https://ems.ben-le.cn";

interface ApiResponse<T = unknown> {
  success: boolean;
  data: T;
  error?: { code: string; message: string };
  meta?: { page: number; pageSize: number; total: number };
}

interface RequestOptions {
  url: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  data?: Record<string, unknown>;
  skipAuth?: boolean; // 跳过 token 认证
}

export async function request<T = unknown>(
  options: RequestOptions
): Promise<ApiResponse<T>> {
  const { url, method = "GET", data, skipAuth = false } = options;

  const header: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (!skipAuth) {
    const token = getToken();
    if (!token) {
      // 不在这里跳转，让调用方通过 authReady 控制流程
      return { success: false, data: null as T, error: { code: "NO_TOKEN", message: "未登录" } };
    }
    header.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await Taro.request({
      url: `${BASE_URL}${url}`,
      method,
      data,
      header,
    });

    if (res.statusCode === 401) {
      clearToken();
      Taro.redirectTo({ url: "/pages/login/index" });
      return { success: false, data: null as T, error: { code: "UNAUTHORIZED", message: "登录已过期" } };
    }

    return res.data as ApiResponse<T>;
  } catch (err) {
    // Taro.request fail：把具体 errMsg 暴露出来便于诊断（ssl/timeout/dns/domain 等）
    const e = err as { errMsg?: string };
    const rawErr = e?.errMsg ?? String(err);
    console.error("[request] 网络错误:", rawErr, err);
    // 识别常见 errMsg → 友好提示
    let title = `网络异常: ${rawErr.slice(0, 40)}`;
    if (rawErr.includes("not in domain list")) title = "小程序合法域名未配置，请联系管理员";
    else if (rawErr.includes("ssl hand shake")) title = "SSL 握手失败，请检查证书或重启小程序";
    else if (rawErr.includes("timeout")) title = "请求超时，请检查网络后重试";
    else if (rawErr.includes("network connect")) title = "网络连接失败，请检查网络";
    Taro.showToast({ title, icon: "none", duration: 5000 });
    return { success: false, data: null as T, error: { code: "NETWORK_ERROR", message: rawErr } };
  }
}
