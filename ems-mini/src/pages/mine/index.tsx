/**
 * 个人中心页 — 根据用户类型显示不同功能入口
 * staff（老师/管理员）：作业管理
 * parent（家长）：我的孩子 / 我的作业
 */

import { View, Text, Button } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { clearToken, getUserType } from "../../utils/auth";
import { request } from "../../utils/request";
import "./index.scss";

export default function MinePage() {
  const userType = getUserType();

  function handleLogout() {
    Taro.showModal({
      title: "确认退出",
      content: "退出后需要重新登录",
      success(res) {
        if (res.confirm) {
          clearToken();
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
    <View className="mine-page">
      <View className="mine-header">
        <Text className="mine-title">个人中心</Text>
        <Text className="mine-role">
          {userType === "parent" ? "家长" : "员工"}
        </Text>
      </View>

      {/* 功能入口 */}
      <View className="mine-section">
        {userType === "staff" && (
          <View
            className="menu-item"
            onClick={() => goTo("/pages/homework/teacher-list")}
          >
            <Text className="menu-icon">📝</Text>
            <Text className="menu-text">作业管理</Text>
            <Text className="menu-arrow">→</Text>
          </View>
        )}

        {userType === "parent" && (
          <View
            className="menu-item"
            onClick={() => goTo("/pages/homework/index")}
          >
            <Text className="menu-icon">📚</Text>
            <Text className="menu-text">我的作业</Text>
            <Text className="menu-arrow">→</Text>
          </View>
        )}
      </View>

      {/* 协议条款入口 */}
      <View className="mine-section">
        <View className="menu-item" onClick={() => goTo("/pages/agreement/user-service")}>
          <Text className="menu-icon">📄</Text>
          <Text className="menu-text">用户服务协议</Text>
          <Text className="menu-arrow">→</Text>
        </View>
        <View className="menu-item" onClick={() => goTo("/pages/agreement/privacy-policy")}>
          <Text className="menu-icon">🔒</Text>
          <Text className="menu-text">隐私政策</Text>
          <Text className="menu-arrow">→</Text>
        </View>
      </View>

      <View className="mine-section">
        <Button className="logout-btn" onClick={handleLogout}>
          退出登录
        </Button>
        <Button className="unbind-btn" onClick={handleUnbindAccount}>
          注销账号
        </Button>
      </View>
    </View>
  );
}
