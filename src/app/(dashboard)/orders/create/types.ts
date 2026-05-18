// 新建订单页面的类型定义

export interface CourseOption {
  id: string;
  name: string;
  skus: {
    id: string;
    name: string | null;
    /** 标准档价格（分），null = 该 SKU 在标准档校区不销售 */
    price: number | null;
    /** 优惠档价格（分），null = 该 SKU 在优惠档校区不销售 */
    priceB: number | null;
    period: number;
    /** seasonal=分季节  rolling=不分季节滚动 */
    seasonality?: string;
    /** 精准可售校区白名单；null 或空 = 按 price/priceB 推导 */
    availableCampusIds?: string[] | null;
    /** 招新优惠标记：享受 scope=1 类政策 */
    isAnnualPlan?: boolean;
    /** 续费优惠档位绑定 ID（指向 type=3 政策；null=非续费优惠 SKU） */
    renewalDiscountPolicyId?: string | null;
    periodTemplates?: {
      id?: string;
      seqNo: number;
      allowedSeasons: string;
      periodHours: number;
      tuition: number | null;
      tuitionB?: number | null;
      textbookGoodsId: string | null;
      textbookPrice: number | null;
      textbookPriceB?: number | null;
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
  /** 招新优惠 SKU 标记（用于前端禁用 scope=1 政策） */
  isAnnualPlan?: boolean;
  /** 续费优惠档位绑定 ID（下单页扫 items 拼自动应用列表） */
  renewalDiscountPolicyId?: string | null;
  /** rolling = 不分季节，前端跳过季节选择 */
  seasonality?: string;
  /** 多期 seasonal SKU 的起点季节（K≥2 时使用，单期 SKU 不需要） */
  startSeason?: SeasonCode | null;
  /** 多期 seasonal SKU 的起点学年 */
  startSeasonYear?: number | null;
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
