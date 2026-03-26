// 新建订单页面的类型定义

export interface CourseOption {
  id: string;
  name: string;
  skus: {
    id: string;
    name: string | null;
    price: number;
    priceB: number | null;
    period: number;
  }[];
}

export interface GoodsOption {
  id: string;
  name: string;
  categoryType: string;
  price: number;
  priceB: number | null;
}

export interface OrderItemRow {
  skuId: string;
  courseName: string;
  skuName: string;
  price: number;
  period: number;
  quantity: number;
}

export interface GoodsItemRow {
  goodsId: string;
  name: string;
  categoryType: string;
  price: number;
  quantity: number;
}

export interface DepositRow {
  id: string;
  amount: number;
  remark: string | null;
  createdAt: string;
}

export interface DiscountPolicyOption {
  id: string;
  name: string;
  type: number; // 1=固定减免 2=特殊定价
  value: number; // 金额（分）
  scope: number;
  needApproval: boolean;
  approverType: number;
  description: string | null;
}

export interface PriceResult {
  totalPrice: number;
  discountPrice: number;
  adjustPrice: number;
  depositPrice: number;
  payPrice: number;
  discountLogs: {
    discountType: number;
    discountName: string;
    discountPrice: number;
  }[];
}

// 商品分类类型标签映射
export const goodsCategoryTypeLabels: Record<string, string> = {
  material: "教材教辅",
  other: "其他",
};
