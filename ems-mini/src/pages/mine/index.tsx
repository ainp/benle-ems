/**
 * 个人中心页 — 根据用户类型显示不同功能入口
 * staff（老师/管理员）：作业管理
 * parent（家长）：我的孩子 / 我的作业
 */

import { View, Text, Button } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { clearToken, getUserType } from "../../utils/auth";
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

      <View className="mine-section">
        <Button className="logout-btn" onClick={handleLogout}>
          退出登录
        </Button>
      </View>
    </View>
  );
}
