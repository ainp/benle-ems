// 财务管理页 - 类型定义与常量

export interface PaymentRow {
  id: string;
  no: string;
  bizType: string; // "order" | "deposit"
  price: number;
  status: number;
  channelCode: string | null;
  channelOrderNo: string | null;
  payMethod: string | null;
  subChannel: string | null;
  proofImages: string[] | null;
  proofRemark: string | null;
  reviewStatus: number;
  reviewComment: string | null;
  reviewTime: string | null;
  reviewer: { id: string; nickname: string } | null;
  successTime: string | null;
  createdAt: string;
  order: {
    id: string;
    no: string;
    student: { id: string; name: string };
    campus: { id: string; name: string };
  } | null;
  deposit: {
    id: string;
    amount: number;
    student: { id: string; name: string };
    campus: { id: string; name: string };
  } | null;
  app: { id: string; name: string } | null;
  _count: { refunds: number };
}

export const BIZ_TYPE_LABEL: Record<string, string> = {
  order: "订单",
  deposit: "定金",
};

export interface SupervisePayRow {
  id: string;
  orderNo: string;
  paymentNo: string | null;
  payPrice: number;
  platformName: string | null;
  checkStatus: number;
  sellerName: string | null;
  createdAt: string;
  order: { id: string; no: string; student: { name: string } };
  campus: { id: string; name: string } | null;
}

export const PAY_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待支付", variant: "outline" },
  5: { label: "已支付待对账", variant: "secondary" }, // 第三方凭证已提交，待财务核对
  10: { label: "已支付", variant: "default" },
  20: { label: "已退款", variant: "destructive" },
  30: { label: "已关闭", variant: "secondary" },
};

export const REVIEW_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "-", variant: "secondary" },
  1: { label: "待审核", variant: "outline" },
  2: { label: "已通过", variant: "default" },
  3: { label: "已拒绝", variant: "destructive" },
};

export const PAY_METHOD_LABEL: Record<string, string> = {
  offline: "第三方",
  wechat: "微信",
  alipay: "支付宝",
};

export const SUB_CHANNEL_LABEL: Record<string, string> = {
  emergency_qr: "应急码",
  pos: "POS机",
  yue_prepay: "粤预付",
  national_supervise: "全国监管",
};

export const CHECK_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  1: { label: "待核对", variant: "outline" },
  2: { label: "已通过", variant: "default" },
  3: { label: "异常", variant: "destructive" },
};
