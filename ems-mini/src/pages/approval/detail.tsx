/**
 * 审批详情页 — 查看订单信息 + 通过/拒绝
 * 从模板消息点击进入时带 orderId 参数
 */

import { useState, useEffect, useCallback } from "react";
import { View, Text, Textarea, Button } from "@tarojs/components";
import Taro, { useRouter } from "@tarojs/taro";
import { request } from "../../utils/request";
import { authReady, getToken } from "../../utils/auth";
import "./detail.scss";

interface ApprovalDetail {
  id: string;
  status: number;
  order: {
    id: string;
    no: string;
    totalPrice: number;
    discountPrice: number;
    payPrice: number;
    remark: string | null;
    student: { name: string } | null;
    campus: { name: string } | null;
    seller: { nickname: string } | null;
    orderDiscounts: Array<{
      discountAmount: number;
      discountPolicy: { name: string; description: string | null };
    }>;
    items: Array<{
      id: string;
      courseName: string;
      skuName: string | null;
      period: number;
      originalPrice: number;
      payPrice: number;
      periods: Array<{
        id: string;
        seqNo: number;
        season: string;
        seasonYear: number;
        periodHours: number;
        tuition: number;
        textbookOriginalPrice: number;
        textbookPaid: number;
      }>;
    }>;
  };
}

const SEASON_LABELS: Record<string, string> = {
  spring: "春",
  summer: "暑",
  autumn: "秋",
  winter: "寒",
};

export default function ApprovalDetailPage() {
  const router = useRouter();
  const orderId = router.params.orderId;

  const [detail, setDetail] = useState<ApprovalDetail | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!orderId) {
      Taro.showToast({ title: "缺少订单参数", icon: "none" });
      setTimeout(() => Taro.switchTab({ url: "/pages/workbench/index" }), 1500);
      return;
    }

    // 等待 autoLogin 完成，检查是否有 token
    await authReady;
    if (!getToken()) {
      Taro.redirectTo({ url: "/pages/login/index" });
      return;
    }

    // 复用审批列表 API，过滤目标订单
    const res = await request<ApprovalDetail[]>({
      url: "/api/wechat/mini/approvals",
    });
    if (res.success && Array.isArray(res.data)) {
      const target = res.data.find((a) => a.order.id === orderId);
      if (target) setDetail(target);
      else Taro.showToast({ title: "审批记录不存在", icon: "none" });
    }
  }, [orderId]);

  useEffect(() => { loadDetail(); }, [loadDetail]);

  async function handleAction(action: "approve" | "reject") {
    if (!orderId) return;
    if (action === "reject" && !comment.trim()) {
      Taro.showToast({ title: "请填写拒绝原因", icon: "none" });
      return;
    }

    setSubmitting(true);
    const res = await request({
      url: `/api/wechat/mini/approvals/${orderId}`,
      method: "POST",
      data: { action, comment: comment.trim() || undefined },
    });
    setSubmitting(false);

    if (res.success) {
      setDone(true);
      Taro.showToast({
        title: action === "approve" ? "已通过" : "已拒绝",
        icon: "success",
      });
      setTimeout(() => Taro.navigateBack(), 1500);
    } else {
      Taro.showToast({ title: res.error?.message || "操作失败", icon: "none" });
    }
  }

  if (!detail) {
    return (
      <View className="detail-page">
        <View className="loading">加载中...</View>
      </View>
    );
  }

  const order = detail.order;

  return (
    <View className="detail-page">
      {/* 订单信息 */}
      <View className="section">
        <Text className="section-title">订单信息</Text>
        <View className="info-row">
          <Text className="info-label">订单号</Text>
          <Text className="info-value mono">{order.no}</Text>
        </View>
        <View className="info-row">
          <Text className="info-label">学生</Text>
          <Text className="info-value">{order.student?.name ?? "-"}</Text>
        </View>
        <View className="info-row">
          <Text className="info-label">校区</Text>
          <Text className="info-value">{order.campus?.name ?? "-"}</Text>
        </View>
        <View className="info-row">
          <Text className="info-label">销售</Text>
          <Text className="info-value">{order.seller?.nickname ?? "-"}</Text>
        </View>
        <View className="info-row">
          <Text className="info-label">商品总价</Text>
          <Text className="info-value">¥{(order.totalPrice / 100).toFixed(2)}</Text>
        </View>
        <View className="info-row">
          <Text className="info-label">优惠总额</Text>
          <Text className="info-value discount">-¥{(order.discountPrice / 100).toFixed(2)}</Text>
        </View>
        <View className="info-row">
          <Text className="info-label">实付金额</Text>
          <Text className="info-value price">¥{(order.payPrice / 100).toFixed(2)}</Text>
        </View>
        {order.remark && (
          <View className="info-row">
            <Text className="info-label">备注</Text>
            <Text className="info-value">{order.remark}</Text>
          </View>
        )}
      </View>

      {/* 课程项 & 期明细 */}
      {order.items.length > 0 && (
        <View className="section">
          <Text className="section-title">课程项目</Text>
          {order.items.map((it) => (
            <View key={it.id} className="item-card">
              <View className="item-head">
                <Text className="item-name">{it.courseName}</Text>
                <Text className="item-amount">¥{(it.payPrice / 100).toFixed(2)}</Text>
              </View>
              <View className="item-meta">
                <Text>{it.skuName || `${it.period}课时包`} · {it.period}课时 · {it.periods.length}期</Text>
              </View>
              {it.periods.length > 0 && (
                <View className="period-list">
                  {it.periods.map((p) => (
                    <View key={p.id} className="period-row">
                      <Text className="period-seq">#{p.seqNo}</Text>
                      <Text className="period-season">{p.seasonYear}{SEASON_LABELS[p.season] ?? p.season}</Text>
                      <Text className="period-hours">{p.periodHours}节</Text>
                      <Text className="period-tuition">学费¥{(p.tuition / 100).toFixed(2)}</Text>
                      <Text className="period-textbook">
                        {p.textbookPaid === 0 && p.textbookOriginalPrice === 0
                          ? "教材免"
                          : `教材¥${(p.textbookPaid / 100).toFixed(2)}`}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          ))}
        </View>
      )}

      {/* 优惠政策详情 */}
      <View className="section">
        <Text className="section-title">使用的优惠政策</Text>
        {order.orderDiscounts.map((od, i) => (
          <View key={i} className="policy-card">
            <View className="policy-name">{od.discountPolicy.name}</View>
            <View className="policy-amount">减免 ¥{(od.discountAmount / 100).toFixed(2)}</View>
            {od.discountPolicy.description && (
              <View className="policy-desc">{od.discountPolicy.description}</View>
            )}
          </View>
        ))}
      </View>

      {/* 审批操作区 */}
      {!done && detail.status === 1 && (
        <View className="section action-section">
          <Text className="section-title">审批意见</Text>
          <Textarea
            className="comment-input"
            placeholder="请输入审批意见（拒绝时必填）"
            value={comment}
            onInput={(e) => setComment(e.detail.value)}
            maxlength={500}
          />
          <View className="action-buttons">
            <Button
              className="reject-btn"
              disabled={submitting}
              onClick={() => handleAction("reject")}
            >
              拒绝
            </Button>
            <Button
              className="approve-btn"
              type="primary"
              disabled={submitting}
              onClick={() => handleAction("approve")}
            >
              通过
            </Button>
          </View>
        </View>
      )}

      {done && (
        <View className="done-banner">
          <Text>审批已完成</Text>
        </View>
      )}
    </View>
  );
}
