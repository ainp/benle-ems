// 财务管理模块 - 共享类型与常量

// 支付单行数据
export interface PaymentRow {
  id: string;
  no: string;
  price: number;
  status: number;
  channelCode: string | null;
  channelOrderNo: string | null;
  successTime: string | null;
  createdAt: string;
  order: {
    id: string;
    no: string;
    student: { id: string; name: string };
    campus: { id: string; name: string };
  };
  app: { id: string; name: string } | null;
  _count: { refunds: number };
}

// 监管核对行数据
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

// 支付状态映射
export const PAY_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待支付", variant: "outline" },
  10: { label: "已支付", variant: "default" },
  20: { label: "已退款", variant: "destructive" },
  30: { label: "已关闭", variant: "secondary" },
};

// 核对状态映射
export const CHECK_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  1: { label: "待核对", variant: "outline" },
  2: { label: "已通过", variant: "default" },
  3: { label: "异常", variant: "destructive" },
};
