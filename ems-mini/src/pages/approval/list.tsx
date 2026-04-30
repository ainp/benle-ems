/**
 * 审批工作台 — 待审批列表
 */

import { useState, useCallback } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { useDidShow, usePullDownRefresh } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import "./list.scss";

interface ApprovalItem {
  id: string;
  status: number;
  createdAt: string;
  order: {
    id: string;
    no: string;
    payPrice: number;
    student: { name: string } | null;
    campus: { name: string } | null;
    seller: { nickname: string } | null;
    orderDiscounts: Array<{
      discountAmount: number;
      discountPolicy: { name: string };
    }>;
    items: Array<{
      id: string;
      courseName: string;
      skuName: string | null;
      period: number;
      periods: Array<{ id: string; seqNo: number; periodHours: number }>;
    }>;
  };
}

export default function ApprovalListPage() {
  const [list, setList] = useState<ApprovalItem[]>([]);
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    // 等待 autoLogin 完成
    await authReady;
    // 检查实际 token（bindLogin 后 token 已存储，即使 authReady 曾为 false）
    if (!getToken()) {
      Taro.redirectTo({ url: "/pages/login/index" });
      return;
    }

    setLoading(true);
    const res = await request<ApprovalItem[]>({
      url: "/api/wechat/mini/approvals",
    });
    if (res.success && Array.isArray(res.data)) {
      setList(res.data);
    }
    setLoading(false);
    Taro.stopPullDownRefresh();
  }, []);

  useDidShow(() => { loadData(); });
  usePullDownRefresh(() => { loadData(); });

  function navigateToDetail(orderId: string) {
    Taro.navigateTo({ url: `/pages/approval/detail?orderId=${orderId}` });
  }

  return (
    <View className="approval-list">
      <View className="list-header">
        <Text className="header-title">待审批 ({list.length})</Text>
      </View>

      {loading && list.length === 0 && (
        <View className="empty-state">
          <Text>加载中...</Text>
        </View>
      )}

      {!loading && list.length === 0 && (
        <View className="empty-state">
          <Text>暂无待审批订单</Text>
        </View>
      )}

      {list.map((item) => (
        <View
          key={item.id}
          className="approval-card"
          onClick={() => navigateToDetail(item.order.id)}
        >
          <View className="card-row">
            <Text className="card-label">订单号</Text>
            <Text className="card-value mono">{item.order.no}</Text>
          </View>
          <View className="card-row">
            <Text className="card-label">学生</Text>
            <Text className="card-value">{item.order.student?.name ?? "-"}</Text>
          </View>
          <View className="card-row">
            <Text className="card-label">校区</Text>
            <Text className="card-value">{item.order.campus?.name ?? "-"}</Text>
          </View>
          <View className="card-row">
            <Text className="card-label">金额</Text>
            <Text className="card-value price">
              ¥{(item.order.payPrice / 100).toFixed(2)}
            </Text>
          </View>
          {item.order.items.length > 0 && (
            <View className="card-row">
              <Text className="card-label">课程</Text>
              <Text className="card-value">
                {item.order.items.map((it) => {
                  const nPeriods = it.periods.length;
                  const tag = nPeriods > 0 ? `（${nPeriods}期×${it.periods[0].periodHours}节）` : `（${it.period}节）`;
                  return `${it.courseName}${tag}`;
                }).join("、")}
              </Text>
            </View>
          )}
          <View className="card-row">
            <Text className="card-label">优惠政策</Text>
            <Text className="card-value">
              {item.order.orderDiscounts
                .map((d) => `${d.discountPolicy.name}（-¥${(d.discountAmount / 100).toFixed(2)}）`)
                .join("、") || "无"}
            </Text>
          </View>
          <View className="card-row">
            <Text className="card-label">销售</Text>
            <Text className="card-value">{item.order.seller?.nickname ?? "-"}</Text>
          </View>
          <View className="card-footer">
            <Text className="card-time">
              {new Date(item.createdAt).toLocaleString("zh-CN")}
            </Text>
            <Text className="card-action">查看详情 →</Text>
          </View>
        </View>
      ))}
    </View>
  );
}
