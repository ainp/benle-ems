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
    console.error("[request] 网络错误:", err);
    Taro.showToast({ title: "网络请求失败", icon: "none" });
    return { success: false, data: null as T, error: { code: "NETWORK_ERROR", message: "网络异常" } };
  }
}
