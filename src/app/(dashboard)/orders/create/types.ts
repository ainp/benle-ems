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
    /** seasonal=分季节  rolling=不分季节滚动 */
    seasonality?: string;
    periodTemplates?: {
      id?: string;
      seqNo: number;
      allowedSeasons: string;
      periodHours: number;
      tuition: number;
      textbookGoodsId: string | null;
      textbookPrice: number;
    }[];
  }[];
}

export interface GoodsOption {
  id: string;
  name: string;
  categoryType: string;
  price: number;
  priceB: number | null;
}

export type SeasonCode = "spring" | "summer" | "autumn" | "winter";

export const seasonLabels: Record<SeasonCode, string> = {
  spring: "春",
  summer: "暑",
  autumn: "秋",
  winter: "寒",
};

export interface OrderPeriodRow {
  seqNo: number;
  /** rolling SKU 时为 null */
  season: SeasonCode | null;
  /** rolling SKU 时为 null */
  seasonYear: number | null;
  classId: string | null;
  // 以下字段由 CourseSku.periodTemplates 推导，前端展示用
  allowedSeasons: SeasonCode[];
  periodHours: number;
  tuition: number;            // 期模板学费（分）
  textbookGoodsId: string | null;
  textbookPrice: number;      // 期模板教材金额（分，0=免）
}

export interface OrderItemRow {
  skuId: string;
  courseId: string;
  courseName: string;
  skuName: string;
  price: number;
  period: number;
  quantity: number;
  /** rolling = 不分季节，前端跳过季节选择 */
  seasonality?: string;
  periods: OrderPeriodRow[];
}

export interface GoodsItemRow {
  goodsId: string;
  name: string;
  categoryType: string;
  price: number;
  quantity: number;
  /** 是否由课程规则自动带出（只读，不可手动增删改） */
  auto?: boolean;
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
