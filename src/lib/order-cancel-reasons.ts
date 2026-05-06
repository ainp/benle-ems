import type { RoleCode } from "./permissions";

export type CancelReasonCode =
  | "customer_request"
  | "course_mismatch"
  | "price_objection"
  | "duplicate"
  | "payment_timeout"
  | "approval_rejected"
  | "operational_void"
  | "other";

export const CANCEL_REASON_CODES = [
  "customer_request",
  "course_mismatch",
  "price_objection",
  "duplicate",
  "payment_timeout",
  "approval_rejected",
  "operational_void",
  "other",
] as const satisfies readonly CancelReasonCode[];

export type CancelReasonMeta = {
  code: CancelReasonCode;
  label: string;
  /** 备注最少字数 */
  minReasonLength: number;
  /** 是否允许在前端 Dialog 中展示给用户选（false = 仅系统自动写入） */
  visibleToUser: boolean;
  /** 仅这些角色可选；undefined = 所有有 orders:write 的角色都可选 */
  allowedRoles?: RoleCode[];
  /** Badge 颜色分组：客户类(灰) / 系统类(蓝) / 运营作废(橙) */
  badgeTone: "neutral" | "system" | "warning";
};

export const CANCEL_REASONS: Record<CancelReasonCode, CancelReasonMeta> = {
  customer_request: {
    code: "customer_request",
    label: "客户主动放弃",
    minReasonLength: 2,
    visibleToUser: true,
    badgeTone: "neutral",
  },
  course_mismatch: {
    code: "course_mismatch",
    label: "课程不合适",
    minReasonLength: 2,
    visibleToUser: true,
    badgeTone: "neutral",
  },
  price_objection: {
    code: "price_objection",
    label: "价格异议",
    minReasonLength: 2,
    visibleToUser: true,
    badgeTone: "neutral",
  },
  duplicate: {
    code: "duplicate",
    label: "重复下单",
    minReasonLength: 2,
    visibleToUser: true,
    badgeTone: "neutral",
  },
  payment_timeout: {
    code: "payment_timeout",
    label: "支付超时",
    minReasonLength: 0,
    visibleToUser: false,
    badgeTone: "system",
  },
  approval_rejected: {
    code: "approval_rejected",
    label: "审批未通过",
    minReasonLength: 0,
    visibleToUser: false,
    badgeTone: "system",
  },
  operational_void: {
    code: "operational_void",
    label: "运营作废",
    minReasonLength: 10,
    visibleToUser: true,
    allowedRoles: ["super_admin", "campus_admin"],
    badgeTone: "warning",
  },
  other: {
    code: "other",
    label: "其他原因", // 微信订阅通知模板枚举值审核要求：必须 4 字"其他原因"，单字"其他"被驳回
    minReasonLength: 10,
    visibleToUser: true,
    badgeTone: "neutral",
  },
};

/** 获取当前角色可见的取消原因列表（前端 RadioGroup 用） */
export function getVisibleReasonsForRoles(roles: RoleCode[]): CancelReasonMeta[] {
  return CANCEL_REASON_CODES
    .map((code) => CANCEL_REASONS[code])
    .filter((meta) => {
      if (!meta.visibleToUser) return false;
      if (!meta.allowedRoles) return true;
      return meta.allowedRoles.some((r) => roles.includes(r));
    });
}

/** 后端兜底校验：当前角色是否有权使用该原因码 */
export function isReasonAllowedForRoles(code: CancelReasonCode, roles: RoleCode[]): boolean {
  const meta = CANCEL_REASONS[code];
  if (!meta) return false;
  if (!meta.visibleToUser) return false; // 系统码不允许前端写入
  if (!meta.allowedRoles) return true;
  return meta.allowedRoles.some((r) => roles.includes(r));
}
