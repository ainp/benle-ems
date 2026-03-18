// 优惠管理模块的类型定义和工具函数

import { formatMoney } from "@/lib/money";

// ========== 类型定义 ==========

export interface Combination {
  id: string;
  name: string;
  campusId: string | null;
  allowParallel: boolean;
  status: number;
  startTime: string | null;
  endTime: string | null;
  createdAt: string;
  skus: Array<{ id: string; skuId: string; combinationPrice: number }>;
}

export interface CouponTemplate {
  id: string;
  name: string;
  description: string | null;
  campusId: string | null;
  lifespanType: number;
  concessionType: number;
  fullAmount: number;
  deductAmount: number;
  discount: number | null;
  createdAt: string;
}

export interface PromotionCode {
  id: string;
  code: string;
  batchId: string;
  status: number;
  campusId: string | null;
  concessionType: number;
  fullAmount: number;
  deductAmount: number;
  discount: number | null;
  endDate: string | null;
  usedAt: string | null;
  createdAt: string;
}

// ========== 状态映射 ==========

export const combinationStatusMap: Record<number, string> = { 0: "草稿", 1: "启用", 2: "停用" };
export const codeStatusMap: Record<number, string> = { 0: "未使用", 1: "已使用", 2: "已过期" };

export function concessionLabel(type: number, deduct: number, discount: number | null) {
  if (type === 1) return `满减 ¥${formatMoney(deduct)}`;
  if (type === 2 && discount !== null) return `${(discount * 10).toFixed(1)}折`;
  return "-";
}
