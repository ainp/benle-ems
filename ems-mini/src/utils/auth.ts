/**
 * 登录 + Token 管理
 * 支持双身份：staff（老师/管理员）和 parent（家长）
 * 提供全局 authReady promise，确保页面在登录完成后再请求数据
 */

import Taro from "@tarojs/taro";
import { request } from "./request";

const TOKEN_KEY = "ems_token";
const USER_TYPE_KEY = "ems_user_type";

export type UserType = "staff" | "parent";

// ========== 全局认证就绪状态 ==========

let _authResolve: (ok: boolean) => void;
/** 等待 autoLogin 完成后再执行（页面 useDidShow 中使用） */
export const authReady: Promise<boolean> = new Promise((resolve) => {
  _authResolve = resolve;
});

// ========== Token 管理 ==========

/** 获取本地存储的 token */
export function getToken(): string | null {
  return Taro.getStorageSync(TOKEN_KEY) || null;
}

/** 存储 token */
export function setToken(token: string) {
  Taro.setStorageSync(TOKEN_KEY, token);
}

/** 清除 token 和用户类型 */
export function clearToken() {
  Taro.removeStorageSync(TOKEN_KEY);
  Taro.removeStorageSync(USER_TYPE_KEY);
}

/** 获取用户类型 */
export function getUserType(): UserType | null {
  return (Taro.getStorageSync(USER_TYPE_KEY) as UserType) || null;
}

/** 存储用户类型 */
export function setUserType(type: UserType) {
  Taro.setStorageSync(USER_TYPE_KEY, type);
}

// ========== 登录方法 ==========

interface LoginResponse {
  token?: string;
  needBind?: boolean;
  userType?: UserType;
}

/** 自动登录：wx.login() → POST /api/wechat/mini/login */
export async function autoLogin(): Promise<boolean> {
  try {
    // 如果已有 token，先尝试直接使用（跳过 wx.login 开销）
    const existingToken = getToken();
    if (existingToken) {
      console.log("[autoLogin] 已有 token，直接使用");
      _authResolve(true);
      return true;
    }

    const loginRes = await Taro.login();
    console.log("[autoLogin] wx.login 结果:", JSON.stringify(loginRes));
    const { code } = loginRes;

    if (!code) {
      console.error("[autoLogin] wx.login 未返回 code");
      _authResolve(false);
      return false;
    }

    const res = await request<LoginResponse>({
      url: "/api/wechat/mini/login",
      method: "POST",
      data: { code },
      skipAuth: true,
    });
    console.log("[autoLogin] API 响应:", JSON.stringify(res));

    if (res.success && res.data?.token) {
      setToken(res.data.token);
      if (res.data.userType) setUserType(res.data.userType);
      _authResolve(true);
      return true;
    }

    if (res.data?.needBind) {
      _authResolve(false);
      return false;
    }

    _authResolve(false);
    return false;
  } catch (err) {
    console.error("[autoLogin] 失败:", err);
    _authResolve(false);
    return false;
  }
}

/** 员工账号绑定登录 */
export async function bindLogin(username: string, password: string): Promise<boolean> {
  try {
    const loginRes = await Taro.login();
    const { code } = loginRes;

    if (!code) {
      Taro.showToast({ title: "获取微信登录凭证失败", icon: "none" });
      return false;
    }

    const res = await request<LoginResponse>({
      url: "/api/wechat/mini/binduser",
      method: "POST",
      data: { code, username, password },
      skipAuth: true,
    });

    if (res.success && res.data?.token) {
      setToken(res.data.token);
      setUserType("staff");
      return true;
    }

    const errMsg = res.error?.message || "绑定失败";
    Taro.showToast({ title: errMsg, icon: "none", duration: 3000 });
    return false;
  } catch (err) {
    console.error("[bindLogin] 异常:", err);
    Taro.showToast({ title: "绑定异常，请重试", icon: "none" });
    return false;
  }
}

/** 家长手机号绑定登录 */
export async function parentBindLogin(mobile: string): Promise<boolean> {
  try {
    const loginRes = await Taro.login();
    const { code } = loginRes;

    if (!code) {
      Taro.showToast({ title: "获取微信登录凭证失败", icon: "none" });
      return false;
    }

    const res = await request<LoginResponse>({
      url: "/api/wechat/mini/parent-binduser",
      method: "POST",
      data: { code, mobile },
      skipAuth: true,
    });

    if (res.success && res.data?.token) {
      setToken(res.data.token);
      setUserType("parent");
      return true;
    }

    const errMsg = res.error?.message || "绑定失败";
    Taro.showToast({ title: errMsg, icon: "none", duration: 3000 });
    return false;
  } catch (err) {
    console.error("[parentBindLogin] 异常:", err);
    Taro.showToast({ title: "绑定异常，请重试", icon: "none" });
    return false;
  }
}
