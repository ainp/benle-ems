// 系统设置页面共享类型定义

export interface CampusSchoolRow {
  id: string;
  sort: number;
  campusId: string;
  schoolDict: {
    id: string;
    name: string;
    level: string;
    district: string;
    address: string | null;
    city: string;
  };
}

export interface CampusRow {
  id: string;
  name: string;
  shortName: string | null;
  address: string | null;
  contactName: string | null;
  contactMobile: string | null;
  status: number;
  sort: number;
  priceTier: number;
  city: string;
  district: string;
  contractCompanyName: string | null;
  contractAddress: string | null;
  contractPhone: string | null;
  contractLegalRep: string | null;
  contractSealUrl: string | null;
}

export interface SchoolDictRow {
  id: string;
  name: string;
  level: string;
  city: string;
  district: string;
  address: string | null;
}

export interface UserRow {
  id: string;
  nickname: string;
  username: string;
  mobile: string | null;
  email: string | null;
  status: number;
  deletedAt?: string | null;
  successor?: { id: string; nickname: string } | null;
  campus: { id: string; name: string } | null;
  userRoles: Array<{ role: { id: string; name: string; code: string } }>;
  userCampuses: Array<{ campus: { id: string; name: string } }>;
  userOrganizations: Array<{ scopeRole: string; organization: { code: string; name: string; shortName: string | null } }>;
  wechatMpOpenId: string | null;
  wechatMiniOpenId: string | null;
}

export interface RoleRow {
  id: string;
  name: string;
  code: string;
  sort: number;
}

export interface DictRow {
  id: string;
  dictType: string;
  label: string;
  value: string;
  sort: number;
  status: number;
}

export interface CategoryOption {
  id: string;
  name: string;
  sort?: number;
  children?: CategoryOption[];
}

export type SeasonCode = "spring" | "summer" | "autumn" | "winter";

export const seasonLabels: Record<SeasonCode, string> = {
  spring: "春",
  summer: "暑",
  autumn: "秋",
  winter: "寒",
};

export interface PeriodTemplateRow {
  id?: string;
  seqNo: number;
  allowedSeasons: string; // 逗号分隔的 SeasonCode
  periodHours: number;
  /** 标准档学费（分），null = 该期在标准档校区不销售（与 SKU.price 联动） */
  tuition: number | null;
  /** 优惠档学费（分），null = 同 tuition（兼容旧数据） */
  tuitionB: number | null;
  textbookGoodsId: string | null;
  /** 标准档教材金额（分） */
  textbookPrice: number | null;
  /** 优惠档教材金额（分），null = 同 textbookPrice */
  textbookPriceB: number | null;
}

export interface CourseSkuRow {
  id: string;
  name: string | null;
  /** 标准档价格（分），null = 该 SKU 在标准档校区不销售 */
  price: number | null;
  /** 优惠档价格（分），null = 该 SKU 在优惠档校区不销售 */
  priceB: number | null;
  period: number;
  /** seasonal=分季节  rolling=不分季节滚动 */
  seasonality?: string;
  /** 排序值，从 0 开始 */
  sort?: number;
  /** 精准可售校区白名单；null/空 = 按 price/priceB 推导 */
  availableCampusIds?: string[] | null;
  /** 招新优惠标记：享受 scope=1「仅招新优惠 SKU」类政策 */
  isAnnualPlan?: boolean;
  /** 续费优惠档位绑定：精确指向一条 type=3 续费政策（null=非续费优惠 SKU） */
  renewalDiscountPolicyId?: string | null;
  periodTemplates: PeriodTemplateRow[];
}

export interface CourseRow {
  id: string;
  name: string;
  seasonTag: string | null;
  status: number;
  description: string | null;
  category: { id: string; name: string };
  skus: CourseSkuRow[];
  _count: { orderItems: number; classes: number };
}

export interface GoodsRow {
  id: string;
  name: string;
  categoryType: string;
  price: number;
  priceB: number | null;
  description: string | null;
  status: number;
  sort: number;
}

export const goodsCategoryTypeLabels: Record<string, string> = {
  material: "教材教辅",
  other: "其他",
};

export interface DiscountPolicyRow {
  id: string;
  name: string;
  type: number; // 1=固定减免 2=特殊定价 3=续费优惠（与 type=1 等价的单值减免）
  value: number; // 标准档金额（分）
  valueB: number | null; // 优惠档金额（分），null=该政策在优惠档校区不可用
  scope: number; // 1=仅招新优惠 SKU / 2=仅续费优惠 SKU
  applyTo: "tuition" | "textbook" | "all";
  businessType: "new" | "renew"; // 招新 / 续费
  needApproval: boolean;
  approverType: number;
  approverUserId: string | null;
  approverUser: { id: string; nickname: string } | null;
  description: string | null;
  sort: number;
  status: number;
}

export const discountPolicyTypeLabels: Record<number, string> = {
  1: "固定减免",
  2: "特殊定价",
  3: "续费优惠",
};

export const businessTypeLabels: Record<"new" | "renew", string> = {
  new: "招新",
  renew: "续费",
};

export const discountPolicyApplyToLabels: Record<DiscountPolicyRow["applyTo"], string> = {
  tuition: "仅学费",
  textbook: "仅教材",
  all: "学费+教材",
};

export const approverTypeLabels: Record<number, string> = {
  1: "校区校长",
  2: "指定审批人",
};

export interface HolidayRow {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  level: number;
  year: number;
  campusId: string | null;
  campus: { id: string; name: string } | null;
  remark: string | null;
  status: number;
  sort: number;
}
