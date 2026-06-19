// 订单详情页 - 类型定义与常量

export interface OrderDetail {
  id: string;
  no: string;
  status: number;
  approvalStatus: number; // 0=不需审批 1=待审批 2=已通过 3=已拒绝
  /** 业务类型：new=招新 renew=续费（v2） */
  businessType: "new" | "renew";
  businessTypeOverride: boolean;
  businessTypeOverrideReason: string | null;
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
    courseId: string | null;
    courseName: string;
    skuName: string | null;
    period: number;
    sku?: { isAnnualPlan: boolean; renewalDiscountPolicyId: string | null } | null;
    seasonTag: string | null;
    originalPrice: number;
    combinationPrice: number;
    couponPrice: number;
    promotionCodePrice: number;
    discountPolicyPrice: number;
    adjustPrice: number;
    payPrice: number;
    periods?: {
      id: string;
      seqNo: number;
      // rolling SKU 的 OrderItemPeriod 这两个字段为 null
      season: string | null;
      seasonYear: number | null;
      periodHours: number;
      tuitionOriginal: number;
      tuitionDiscount: number;
      tuition: number;
      textbookGoodsId: string | null;
      textbookOriginalPrice: number;
      textbookPaid: number;
      textbookRevenueRecognized: boolean;
      consumedHours: number;
      refundedAt: string | null;
      refundAmount: number | null;
      textbookGoods?: { id: string; name: string } | null;
      class?: { id: string; no: string; name: string } | null;
    }[];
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
    accountType: string | null;
  }[];
  // 双账户范围的「账户池」口径（本单购买 + 该生账户池余额；详见 OrderClassHours.tsx）
  accountPools: {
    rootCategoryId: string;
    accountType: string;
    orderPurchased: number;
    poolPeriod: number;
    poolPeriodRemains: number;
    poolTuitionRemains: number;
  }[];
  payment: {
    id: string;
    no: string;
    status: number;
    payMethod: string | null;
    subChannel: string | null;
    reviewStatus: number;
    reviewComment: string | null;
    reviewer: { id: string; nickname: string } | null;
    reviewTime: string | null;
    proofImages: string[] | null;
    successTime: string | null;
    refunds: { refundType: number; approvalStatus: number }[];
  } | null;
  agreements: {
    id: string;
    agreementNo: string;
    sequenceNo: number;
    status: number;
    courseName: string | null;
    totalPeriod: number | null;
    totalAmount: number | null;
    signedAt: string | null;
    pdfUrl: string | null;
    orderItemPeriodId: string | null;
  }[];
  refunds?: {
    id: string;
    no: string;
    refundPeriods: number | null;
    refundPrice: number;
    approvalStatus: number;
    createdAt: string;
    approvedAt: string | null;
    reason: string | null;
    course: { id: string; name: string } | null;
    operator: { id: string; nickname: string } | null;
    approver: { id: string; nickname: string } | null;
    periodsInOrder: number;
    amountInOrder: number;
  }[];

  // 整单退费 pending/approved 标记（详情页用来联动期级按钮 + 控制"整单退费"入口）
  hasPendingOrderRefund?: boolean;
  // 该订单下「待审批的按期退费」涉及到的 OrderItemPeriod IDs（详情页期级按钮 disabled 用）
  pendingPeriodRefundIds?: string[];

  // 取消审计（status=30 时填充）
  cancelledAt: string | null;
  cancelReasonCode: string | null;
  cancelReason: string | null;
  cancelledBy: { id: string; nickname: string; username: string } | null;
  cancelLog: {
    id: string;
    fromStatus: number;
    reasonCode: string | null;
    reason: string | null;
    metadata: {
      releasedCouponIds?: string[];
      releasedPromotionCodeIds?: string[];
      releasedDepositIds?: string[];
      closedPaymentIds?: string[];
      // 金额聚合（分），事后 SQL 直接查"取消单释放了多少钱"无需 join
      releasedCouponAmount?: number;
      releasedPromotionCodeAmount?: number;
      releasedDepositAmount?: number;
      closedPaymentAmount?: number;
    } | null;
    createdAt: string;
    operator: { id: string; nickname: string; username: string } | null;
  } | null;

  // 转期补差订单：反查关联的源转期 + 原订单
  sourceTransfer: {
    id: string;
    status: string;
    fromSeason: string;
    fromSeasonYear: number;
    toSeason: string;
    toSeasonYear: number;
    priceDeltaCents: number | null;
    sourcePeriodId: string;
    sourcePeriodSeqNo: number;
    sourceOrderId: string;
    sourceOrderNo: string;
  } | null;
}

export const STATUS_MAP: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待支付", variant: "outline" },
  5: { label: "已支付待对账", variant: "secondary" },
  10: { label: "已对账", variant: "default" },
  20: { label: "已完成", variant: "secondary" },
  30: { label: "已取消", variant: "destructive" },
  40: { label: "已退费", variant: "destructive" },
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

export const REVIEW_STATUS_MAP: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "不适用", variant: "secondary" },
  1: { label: "待对账", variant: "outline" },
  2: { label: "对账通过", variant: "default" },
  3: { label: "对账异常", variant: "destructive" },
};

export const PAY_METHOD_MAP: Record<string, string> = {
  offline: "第三方",
  wechat: "微信支付",
  alipay: "支付宝",
};

export const SUB_CHANNEL_MAP: Record<string, string> = {
  emergency_qr: "应急码",
  pos: "POS机",
  yue_prepay: "粤预付",
  national_supervise: "全国监管平台",
};
