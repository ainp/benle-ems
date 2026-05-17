/**
 * 线索卡片 — unfollowed / today 列表共用
 * 点击进详情；自动展示跟进阶段 + 跟进时长 / 创建时长徽标 + 渠道
 */

import { View, Text } from "@tarojs/components";
import Taro from "@tarojs/taro";
import {
  PROGRESS_LABELS,
  describeFollowUpAge,
  formatRelativeTime,
  type LeadCardData,
} from "../../utils/leads";

interface LeadCardProps {
  lead: LeadCardData;
  /** today 模式：用 createdAt 展示「N 分钟前」；unfollowed 模式：用 SLA 徽标 */
  mode?: "unfollowed" | "today";
}

export function LeadCard({ lead, mode = "unfollowed" }: LeadCardProps) {
  const open = () => {
    Taro.navigateTo({ url: `/pages/leads/detail?id=${lead.id}` });
  };

  const age = mode === "unfollowed" ? describeFollowUpAge(lead) : null;

  return (
    <View className="lead-card" onClick={open}>
      <View className="lead-main">
        <View className="lead-row-1">
          <Text className="lead-name">{lead.student.name}</Text>
          {lead.student.mobile && <Text className="lead-mobile">{lead.student.mobile}</Text>}
        </View>
        <View className="lead-row-2">
          <Text className="lead-badge lead-badge-progress">
            {PROGRESS_LABELS[lead.followUpProgress] ?? "-"}
          </Text>
          {age && (
            <Text
              className={`lead-badge ${age.overdue ? "lead-badge-overdue" : "lead-badge-normal"}`}
            >
              {age.label}
            </Text>
          )}
          {mode === "today" && (
            <Text className="lead-badge lead-badge-normal">
              {formatRelativeTime(lead.createdAt)}
            </Text>
          )}
          {lead.channel && <Text className="lead-channel">来源: {lead.channel}</Text>}
        </View>
      </View>
      <Text className="lead-arrow">›</Text>
    </View>
  );
}
