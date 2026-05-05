/**
 * 登录页 — 支持员工绑定（用户名+密码）和家长绑定（手机号）
 */

import { useState } from "react";
import { View, Text, Input, Button, Checkbox } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { bindLogin, parentBindLogin, getUserType } from "../../utils/auth";
import "./index.scss";

type BindMode = "staff" | "parent";

export default function LoginPage() {
  const [mode, setMode] = useState<BindMode>("staff");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [mobile, setMobile] = useState("");
  const [loading, setLoading] = useState(false);
  const [agreed, setAgreed] = useState(false);

  function openUserService() {
    Taro.navigateTo({ url: "/pages/agreement/user-service" });
  }
  function openPrivacyPolicy() {
    Taro.navigateTo({ url: "/pages/agreement/privacy-policy" });
  }

  /** 跳转到首页（根据用户类型） */
  function goHome(userType: string | null) {
    if (userType === "parent") {
      Taro.redirectTo({ url: "/pages/homework/index" });
    } else {
      Taro.switchTab({ url: "/pages/approval/list" });
    }
  }

  async function handleStaffLogin() {
    if (!agreed) {
      Taro.showToast({ title: "请先阅读并勾选同意协议", icon: "none" });
      return;
    }
    if (!username.trim() || !password.trim()) {
      Taro.showToast({ title: "请输入账号和密码", icon: "none" });
      return;
    }

    setLoading(true);
    const ok = await bindLogin(username.trim(), password.trim());
    setLoading(false);

    if (ok) {
      Taro.showToast({ title: "绑定成功", icon: "success" });
      goHome("staff");
    }
  }

  async function handleParentLogin() {
    if (!agreed) {
      Taro.showToast({ title: "请先阅读并勾选同意协议", icon: "none" });
      return;
    }
    if (!mobile.trim()) {
      Taro.showToast({ title: "请输入手机号", icon: "none" });
      return;
    }
    if (!/^1\d{10}$/.test(mobile.trim())) {
      Taro.showToast({ title: "请输入正确的手机号", icon: "none" });
      return;
    }

    setLoading(true);
    const ok = await parentBindLogin(mobile.trim());
    setLoading(false);

    if (ok) {
      Taro.showToast({ title: "绑定成功", icon: "success" });
      goHome("parent");
    }
  }

  return (
    <View className="login-page">
      <View className="login-header">
        <Text className="login-title">本乐宇宙</Text>
        <Text className="login-subtitle">首次使用请绑定您的账号</Text>
      </View>

      {/* 身份切换 */}
      <View className="mode-tabs">
        <View
          className={`mode-tab ${mode === "staff" ? "active" : ""}`}
          onClick={() => setMode("staff")}
        >
          <Text className="tab-text">员工登录</Text>
        </View>
        <View
          className={`mode-tab ${mode === "parent" ? "active" : ""}`}
          onClick={() => setMode("parent")}
        >
          <Text className="tab-text">家长登录</Text>
        </View>
      </View>

      {/* 员工表单 */}
      {mode === "staff" && (
        <View className="login-form">
          <View className="form-item">
            <Text className="label">用户名</Text>
            <Input
              className="input"
              placeholder="请输入系统登录名"
              value={username}
              onInput={(e) => setUsername(e.detail.value)}
            />
          </View>

          <View className="form-item">
            <Text className="label">密码</Text>
            <Input
              className="input"
              placeholder="请输入密码"
              password
              value={password}
              onInput={(e) => setPassword(e.detail.value)}
            />
          </View>

          <Button
            className="login-btn"
            type="primary"
            loading={loading}
            disabled={!agreed}
            onClick={handleStaffLogin}
          >
            绑定并登录
          </Button>
        </View>
      )}

      {/* 家长表单 */}
      {mode === "parent" && (
        <View className="login-form">
          <View className="form-item">
            <Text className="label">手机号</Text>
            <Input
              className="input"
              placeholder="请输入注册手机号"
              type="number"
              maxlength={11}
              value={mobile}
              onInput={(e) => setMobile(e.detail.value)}
            />
          </View>

          <View className="form-hint">
            <Text className="hint-text">
              请输入在学校登记的手机号码，如未找到请联系学校老师
            </Text>
          </View>

          <Button
            className="login-btn parent-btn"
            loading={loading}
            disabled={!agreed}
            onClick={handleParentLogin}
          >
            绑定并登录
          </Button>
        </View>
      )}

      {/* 协议授权同意（员工 / 家长 共用） */}
      <View className="agreement-consent">
        <View className="checkbox-row" onClick={() => setAgreed(!agreed)}>
          <Checkbox value="agreed" checked={agreed} className="agree-cb" />
          <View className="agree-text">
            <Text>我已阅读并同意</Text>
            <Text className="link" onClick={(e) => { e.stopPropagation(); openUserService(); }}>《用户服务协议》</Text>
            <Text>与</Text>
            <Text className="link" onClick={(e) => { e.stopPropagation(); openPrivacyPolicy(); }}>《隐私政策》</Text>
          </View>
        </View>
        <Text className="agree-hint">
          首次登录将收集您的微信 OpenID；选择"家长登录"时将收集您输入的手机号用于
          匹配学生家长身份。详见上述协议。
        </Text>
      </View>
    </View>
  );
}
