// 订单详情页类型定义与常量

export interface OrderDetail {
  id: string;
  no: string;
  status: number;
  totalPrice: number;
  discountPrice: number;
  adjustPrice: number;
  walletPrice: number;
  payPrice: number;
  remark: string | null;
  createdAt: string;
  payTime: string | null;
  student: { id: string; name: string; mobile: string | null };
  campus: { id: string; name: string };
  seller: { id: string; nickname: string } | null;
  items: {
    id: string;
    courseName: string;
    skuName: string | null;
    period: number;
    seasonTag: string | null;
    originalPrice: number;
    combinationPrice: number;
    couponPrice: number;
    promotionCodePrice: number;
    adjustPrice: number;
    payPrice: number;
  }[];
  discountLogs: {
    id: string;
    discountType: number;
    discountName: string | null;
    beforePrice: number;
    discountPrice: number;
    afterPrice: number;
    createdAt: string;
  }[];
  classHours: {
    id: string;
    period: number;
    periodRemains: number;
    tuition: number;
    tuitionRemains: number;
    accountType: string | null;
  }[];
}

// 订单状态映射（v2.1 与 order-detail-types.ts 保持同步）
export const STATUS_MAP: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待支付", variant: "outline" },
  5: { label: "已支付待对账", variant: "secondary" },
  10: { label: "已对账", variant: "default" },
  20: { label: "已完成", variant: "secondary" },
  30: { label: "已取消", variant: "destructive" },
};

// 优惠类型映射
export const DISCOUNT_TYPE_MAP: Record<number, string> = {
  1: "组合优惠",
  2: "优惠券",
  3: "优惠码",
  4: "调价",
};
