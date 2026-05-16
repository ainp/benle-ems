/**
 * 工作台 — 审批人视角
 * 待审批订单列表（直接嵌入，不再通过额外的 tab）
 */

import { useState, useCallback, useEffect } from "react";
import { View, Text } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { request } from "../../utils/request";

interface ApprovalItem {
  id: string;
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
      courseName: string;
      period: number;
      periods: Array<{ periodHours: number }>;
    }>;
  };
}

export default function ApproverView() {
  const [list, setList] = useState<ApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await request<ApprovalItem[]>({
      url: "/api/wechat/mini/approvals",
    });
    if (res.success && Array.isArray(res.data)) setList(res.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function goDetail(orderId: string) {
    Taro.navigateTo({ url: `/pages/approval/detail?orderId=${orderId}` });
  }

  return (
    <View>
      <View className="kpi-row">
        <View className="kpi-card kpi-large">
          <Text className="kpi-value pending">{list.length}</Text>
          <Text className="kpi-label">待我审批</Text>
        </View>
      </View>

      {loading && list.length === 0 && (
        <View className="empty-state"><Text>加载中...</Text></View>
      )}

      {!loading && list.length === 0 && (
        <View className="empty-state">
          <Text className="empty-icon">✅</Text>
          <Text>暂无待审批订单</Text>
        </View>
      )}

      {list.map((item) => (
        <View
          key={item.id}
          className="approval-card"
          onClick={() => goDetail(item.order.id)}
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
                {item.order.items
                  .map((it) => {
                    const n = it.periods.length;
                    const tag = n > 0 ? `（${n}期×${it.periods[0].periodHours}节）` : `（${it.period}节）`;
                    return `${it.courseName}${tag}`;
                  })
                  .join("、")}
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
