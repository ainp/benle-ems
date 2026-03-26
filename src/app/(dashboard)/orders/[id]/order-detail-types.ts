// 订单详情页 - 类型定义与常量

export interface OrderDetail {
  id: string;
  no: string;
  status: number;
  approvalStatus: number; // 0=不需审批 1=待审批 2=已通过 3=已拒绝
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
    discountPolicyPrice: number;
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
  orderDiscounts: {
    id: string;
    discountPolicyId: string;
    discountAmount: number;
    discountPolicy: {
      name: string;
      type: number;
      value: number;
      description: string | null;
    };
  }[];
  approval: {
    id: string;
    status: number;
    approverUser: { id: string; nickname: string } | null;
    approverComment: string | null;
    approvedAt: string | null;
  } | null;
  classHours: {
    id: string;
    period: number;
    periodRemains: number;
    tuition: number;
    tuitionRemains: number;
  }[];
}

export const STATUS_MAP: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待支付", variant: "outline" },
  10: { label: "已支付", variant: "default" },
  20: { label: "已完成", variant: "secondary" },
  30: { label: "已取消", variant: "destructive" },
};

export const DISCOUNT_TYPE_MAP: Record<number, string> = {
  1: "组合优惠",
  2: "优惠券",
  3: "优惠码",
  4: "调价",
  5: "定金抵扣",
  6: "优惠政策",
};

export const APPROVAL_STATUS_MAP: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "无需审批", variant: "secondary" },
  1: { label: "待审批", variant: "outline" },
  2: { label: "已通过", variant: "default" },
  3: { label: "已拒绝", variant: "destructive" },
};
