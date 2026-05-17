/**
 * 线索详情：学生信息 + 跟进时间线 + sticky 底部"打电话/发微信/记录跟进"
 */

import { useState } from "react";
import { View, Text, ScrollView } from "@tarojs/components";
import Taro, { useDidShow, useRouter } from "@tarojs/taro";
import { request } from "../../utils/request";
import {
  PROGRESS_LABELS,
  CONTACT_LABELS,
  CONTACT_ICONS,
  formatRelativeTime,
  getChannelLabel,
} from "../../utils/leads";
import "./leads.scss";

interface FollowUp {
  id: string;
  contactType: number;
  intention: number | null;
  followUpProgress: number | null;
  detail: string | null;
  result: string | null;
  createdAt: string;
  createdByUser: { id: string; nickname: string } | null;
}

interface Visit {
  id: string;
  visitedTime: string;
  validTurn: boolean;
  remark: string | null;
}

interface LeadDetail {
  id: string;
  followUpProgress: number;
  intention: number;
  channel: string | null;
  channelDetail: string | null;
  remark: string | null;
  createdAt: string;
  firstTouchedAt: string | null;
  lastFollowUpAt: string | null;
  student: {
    id: string;
    name: string;
    mobile: string | null;
    gender: number | null;
    birthday: string | null;
  };
  campus: { id: string; name: string };
  salesUser: { id: string; nickname: string } | null;
  followUps: FollowUp[];
  visits: Visit[];
}

export default function LeadDetailPage() {
  const router = useRouter();
  const id = router.params.id || "";
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    if (!id) return;
    setLoading(true);
    const res = await request<LeadDetail>({ url: `/api/wechat/mini/leads/${id}` });
    if (res.success && res.data) setLead(res.data);
    setLoading(false);
  }

  useDidShow(() => {
    void load();
  });

  function call() {
    if (!lead?.student.mobile) {
      Taro.showToast({ title: "未填写手机号", icon: "none" });
      return;
    }
    Taro.makePhoneCall({ phoneNumber: lead.student.mobile }).catch(() => {});
  }

  function copyMobile() {
    if (!lead?.student.mobile) {
      Taro.showToast({ title: "未填写手机号", icon: "none" });
      return;
    }
    Taro.setClipboardData({
      data: lead.student.mobile,
      success: () => {
        Taro.showToast({ title: "手机号已复制，请粘贴到微信查找", icon: "none", duration: 2500 });
      },
    });
  }

  function gotoFollowUp() {
    if (!lead) return;
    // P1-7 必须带 leadCampusId，避免 mini follow-ups route 兜底取 ctx.campusIds[0] 导致跟进记录归错校区
    Taro.navigateTo({
      url: `/pages/leads/follow-up?leadId=${lead.id}&studentId=${lead.student.id}&leadCampusId=${lead.campus.id}&studentName=${encodeURIComponent(lead.student.name || "")}`,
    });
  }

  if (loading) {
    return (
      <View className="detail-page">
        <View className="loading-text">加载中...</View>
      </View>
    );
  }

  if (!lead) {
    return (
      <View className="detail-page">
        <View className="empty-state">
          <Text className="empty-icon">🚫</Text>
          <Text className="empty-text">线索不存在或无权访问</Text>
        </View>
      </View>
    );
  }

  return (
    <View>
      <ScrollView scrollY className="detail-page">
        {/* 学生信息卡 */}
        <View className="detail-card">
          <Text className="detail-name">{lead.student.name}</Text>
          <View className="detail-row">
            <Text className="detail-label">手机号</Text>
            <Text className="detail-value">{lead.student.mobile || "-"}</Text>
          </View>
          <View className="detail-row">
            <Text className="detail-label">跟进阶段</Text>
            <Text className="detail-value">{PROGRESS_LABELS[lead.followUpProgress] || "-"}</Text>
          </View>
          <View className="detail-row">
            <Text className="detail-label">意向度</Text>
            <Text className="detail-value">
              {lead.intention ? "★".repeat(lead.intention) + "☆".repeat(5 - lead.intention) : "-"}
            </Text>
          </View>
          <View className="detail-row">
            <Text className="detail-label">来源渠道</Text>
            <Text className="detail-value">{getChannelLabel(lead.channel)}</Text>
          </View>
          <View className="detail-row">
            <Text className="detail-label">创建于</Text>
            <Text className="detail-value">{formatRelativeTime(lead.createdAt)}</Text>
          </View>
          {lead.lastFollowUpAt && (
            <View className="detail-row">
              <Text className="detail-label">最近跟进</Text>
              <Text className="detail-value">{formatRelativeTime(lead.lastFollowUpAt)}</Text>
            </View>
          )}
          {lead.remark && (
            <View className="detail-row">
              <Text className="detail-label">备注</Text>
              <Text className="detail-value">{lead.remark}</Text>
            </View>
          )}
        </View>

        {/* 跟进时间线 */}
        <View className="detail-card">
          <Text className="detail-section-title">跟进记录 ({lead.followUps.length})</Text>
          {lead.followUps.length === 0 ? (
            <Text className="lead-channel">暂无跟进记录</Text>
          ) : (
            <View className="timeline">
              {lead.followUps.map((f) => (
                <View key={f.id} className="timeline-item">
                  <View className="timeline-icon">{CONTACT_ICONS[f.contactType] || "📝"}</View>
                  <View className="timeline-content">
                    <View className="timeline-row-1">
                      <Text className="timeline-type">
                        {CONTACT_LABELS[f.contactType] || "跟进"} ·{" "}
                        {f.createdByUser?.nickname || "未知"}
                      </Text>
                      <Text className="timeline-time">{formatRelativeTime(f.createdAt)}</Text>
                    </View>
                    {f.detail && <Text className="timeline-detail">{f.detail}</Text>}
                    {f.result && <Text className="timeline-detail">结果：{f.result}</Text>}
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      {/* sticky 底部操作栏 */}
      <View className="sticky-bar">
        <View className="sticky-btn sticky-btn-outline" onClick={call}>
          📞 打电话
        </View>
        <View className="sticky-btn sticky-btn-outline" onClick={copyMobile}>
          💬 复制手机
        </View>
        <View className="sticky-btn sticky-btn-primary" onClick={gotoFollowUp}>
          ✍ 记录跟进
        </View>
      </View>
    </View>
  );
}
