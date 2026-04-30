"use client";

import { create } from "zustand";
import type { OrderItemRow, GoodsItemRow } from "@/app/(dashboard)/orders/create/types";

/**
 * 新建订单表单草稿存储（内存级，非 localStorage）。
 * 用途：Tab 切换导致组件卸载/重载时，保留用户已填写的表单数据。
 * 提交成功后清除草稿。
 */

interface OrderDraftState {
  studentId: string;
  remark: string;
  items: OrderItemRow[];
  goodsItems: GoodsItemRow[];
  selectedDepositIds: string[];
  selectedPolicyIds: string[];
  customPolicyAmounts: Record<string, number>;
  hasDraft: boolean;
}

interface OrderDraftStore extends OrderDraftState {
  saveDraft: (draft: Partial<OrderDraftState>) => void;
  clearDraft: () => void;
}

const emptyState: OrderDraftState = {
  studentId: "",
  remark: "",
  items: [],
  goodsItems: [],
  selectedDepositIds: [],
  selectedPolicyIds: [],
  customPolicyAmounts: {},
  hasDraft: false,
};

export const useOrderDraft = create<OrderDraftStore>((set) => ({
  ...emptyState,
  saveDraft: (draft) => set({ ...draft, hasDraft: true }),
  clearDraft: () => set(emptyState),
}));
