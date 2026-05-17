/**
 * 设置页 — 协议 / 隐私 / 退出 / 注销
 * 顶部展示角色徽章（从工作台缓存上下文读取）
 */

import { View, Text, Button } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { clearToken, getUserType } from "../../utils/auth";
import {
  getCachedWorkbench,
  clearCachedWorkbench,
  ROLE_BADGE_LABEL,
} from "../../utils/workbench";
import { request } from "../../utils/request";
import "./index.scss";

export default function SettingsPage() {
  const userType = getUserType();
  const ctx = getCachedWorkbench();
  const roleLabel =
    (ctx && ROLE_BADGE_LABEL[ctx.workbench]) ||
    (userType === "parent" ? ROLE_BADGE_LABEL.parent : ROLE_BADGE_LABEL.default);
  const notificationUnread = ctx?.notificationUnread ?? 0;

  function handleLogout() {
    Taro.showModal({
      title: "确认退出",
      content: "退出后需要重新登录",
      success(res) {
        if (res.confirm) {
          clearToken();
          clearCachedWorkbench();
          Taro.redirectTo({ url: "/pages/login/index" });
        }
      },
    });
  }

  function handleUnbindAccount() {
    Taro.showModal({
      title: "确认注销账号",
      content:
        "注销将立即解除微信与本账号的绑定关系，并删除手机号关联记录。学校教务历史业务数据（如出勤）出于学籍合规保留至学生离校。是否确认？",
      confirmColor: "#e74c3c",
      success: async (res) => {
        if (!res.confirm) return;
        Taro.showLoading({ title: "处理中..." });
        const r = await request<{ message: string }>({
          url: "/api/wechat/mini/account-unbind",
          method: "POST",
        });
        Taro.hideLoading();
        if (r.success) {
          Taro.showToast({ title: r.data?.message ?? "已注销", icon: "success", duration: 2000 });
          setTimeout(() => {
            clearToken();
            clearCachedWorkbench();
            Taro.redirectTo({ url: "/pages/login/index" });
          }, 1200);
        } else {
          Taro.showToast({ title: r.error?.message ?? "注销失败", icon: "none" });
        }
      },
    });
  }

  function goTo(url: string) {
    Taro.navigateTo({ url });
  }

  return (
    <View className="settings-page">
      {/* 顶部用户信息卡 */}
      <View className="profile-card">
        <View className="profile-avatar">
          <Text className="avatar-emoji">{userType === "parent" ? "👨‍👩‍👧" : "👤"}</Text>
        </View>
        <View className="profile-info">
          <Text className="profile-title">{roleLabel}</Text>
          {ctx && ctx.campusNames.length > 0 && (
            <Text className="profile-subtitle">{ctx.campusNames.join(" · ")}</Text>
          )}
        </View>
      </View>

      {/* 消息中心 */}
      <View className="menu-section">
        <View className="menu-item" onClick={() => goTo("/pages/notifications/index")}>
          <Text className="menu-icon">🔔</Text>
          <Text className="menu-text">站内消息</Text>
          {notificationUnread > 0 && (
            <Text className="menu-badge">{notificationUnread > 99 ? "99+" : notificationUnread}</Text>
          )}
          <Text className="menu-arrow">›</Text>
        </View>
      </View>

      {/* 协议条款 */}
      <View className="menu-section">
        <View className="menu-item" onClick={() => goTo("/pages/agreement/user-service")}>
          <Text className="menu-icon">📄</Text>
          <Text className="menu-text">用户服务协议</Text>
          <Text className="menu-arrow">›</Text>
        </View>
        <View className="menu-item" onClick={() => goTo("/pages/agreement/privacy-policy")}>
          <Text className="menu-icon">🔒</Text>
          <Text className="menu-text">隐私政策</Text>
          <Text className="menu-arrow">›</Text>
        </View>
      </View>

      {/* 账号操作 */}
      <View className="action-section">
        <Button className="logout-btn" onClick={handleLogout}>退出登录</Button>
        <Button className="unbind-btn" onClick={handleUnbindAccount}>注销账号</Button>
      </View>
    </View>
  );
}
