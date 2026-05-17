/** 销售线索小程序共享工具 */

export const PROGRESS_LABELS: Record<number, string> = {
  0: "未跟进",
  1: "首咨新增",
  2: "跟进中",
  3: "已约访",
  4: "已到访",
  5: "已成交",
  6: "无效线索",
  7: "流失",
};

export const CONTACT_LABELS: Record<number, string> = {
  1: "电话",
  2: "微信",
  3: "到访",
  4: "面谈",
};

export const CONTACT_ICONS: Record<number, string> = {
  1: "📞",
  2: "💬",
  3: "📍",
  4: "👥",
};

// 来源渠道翻译（与 PC src/app/(dashboard)/marketing/lead-form-fields.tsx 的 CHANNELS 保持一致）
export const CHANNEL_LABELS: Record<string, string> = {
  natural: "自然到访",
  online: "线上推广",
  offline: "线下活动",
  referral: "转介绍",
  partner: "合作渠道",
  telemarketing: "电销",
  other: "其他",
};

export function getChannelLabel(code: string | null | undefined, fallback = "-"): string {
  if (!code) return fallback;
  return CHANNEL_LABELS[code] ?? code;
}

// 与后端 src/lib/lead-sla.ts 保持一致（小程序无法直接 import 主仓代码）
export const SLA_FIRST_TOUCH_HOURS = 24;
export const SLA_FOLLOW_UP_DAYS = 7;

export interface LeadCardData {
  id: string;
  followUpProgress: number;
  intention: number;
  channel: string | null;
  createdAt: string;
  firstTouchedAt: string | null;
  lastFollowUpAt: string | null;
  student: { id: string; name: string; mobile: string | null };
  salesUser?: { id: string; nickname: string } | null;
}

export interface FollowUpAge {
  label: string;
  overdue: boolean;
}

export function describeFollowUpAge(lead: LeadCardData): FollowUpAge | null {
  if ([5, 6, 7].includes(lead.followUpProgress)) return null;

  if (!lead.firstTouchedAt) {
    const hours = (Date.now() - new Date(lead.createdAt).getTime()) / (60 * 60 * 1000);
    if (hours < 1) return { label: "刚创建", overdue: false };
    if (hours < 24) return { label: `未首触 ${Math.floor(hours)}h`, overdue: hours >= SLA_FIRST_TOUCH_HOURS };
    return { label: `未首触 ${Math.floor(hours / 24)} 天`, overdue: true };
  }

  if (lead.lastFollowUpAt) {
    const days = (Date.now() - new Date(lead.lastFollowUpAt).getTime()) / (24 * 60 * 60 * 1000);
    if (days < 1) return { label: "今天跟进", overdue: false };
    return { label: `已 ${Math.floor(days)} 天`, overdue: days >= SLA_FOLLOW_UP_DAYS };
  }
  return null;
}

export function formatRelativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const minutes = ms / (60 * 1000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${Math.floor(minutes)} 分钟前`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.floor(hours)} 小时前`;
  const days = hours / 24;
  if (days < 30) return `${Math.floor(days)} 天前`;
  return new Date(iso).toLocaleDateString("zh-CN");
}
