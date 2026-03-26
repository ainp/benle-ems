/**
 * 个人中心页
 */

import { View, Text, Button } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { clearToken } from "../../utils/auth";
import "./index.scss";

export default function MinePage() {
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

  return (
    <View className="mine-page">
      <View className="mine-header">
        <Text className="mine-title">个人中心</Text>
      </View>

      <View className="mine-section">
        <Button className="logout-btn" onClick={handleLogout}>
          退出登录
        </Button>
      </View>
    </View>
  );
}
