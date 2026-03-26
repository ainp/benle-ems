/**
 * 登录页 — 小程序账号绑定
 * 当 autoLogin 失败（needBind）时跳转到此页面
 */

import { useState } from "react";
import { View, Text, Input, Button } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { bindLogin } from "../../utils/auth";
import "./index.scss";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    if (!username.trim() || !password.trim()) {
      Taro.showToast({ title: "请输入账号和密码", icon: "none" });
      return;
    }

    setLoading(true);
    const ok = await bindLogin(username.trim(), password.trim());
    setLoading(false);

    if (ok) {
      Taro.showToast({ title: "绑定成功", icon: "success" });
      Taro.switchTab({ url: "/pages/approval/list" });
    }
  }

  return (
    <View className="login-page">
      <View className="login-header">
        <Text className="login-title">EMS 审批系统</Text>
        <Text className="login-subtitle">首次使用请绑定您的系统账号</Text>
      </View>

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
          onClick={handleLogin}
        >
          绑定并登录
        </Button>
      </View>
    </View>
  );
}
