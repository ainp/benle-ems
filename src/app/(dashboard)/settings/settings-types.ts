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
  tuition: number;
  textbookGoodsId: string | null;
  textbookPrice: number;
}

export interface CourseSkuRow {
  id: string;
  name: string | null;
  price: number;
  priceB: number | null;
  period: number;
  /** seasonal=分季节  rolling=不分季节滚动 */
  seasonality?: string;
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
  type: number; // 1=固定减免 2=特殊定价
  value: number; // 金额（分）
  scope: number; // 1=仅年报
  needApproval: boolean; // 是否需要审批
  approverType: number; // 1=campus_admin 2=designated
  approverUserId: string | null;
  approverUser: { id: string; nickname: string } | null;
  description: string | null;
  sort: number;
  status: number;
}

export const discountPolicyTypeLabels: Record<number, string> = {
  1: "固定减免",
  2: "特殊定价",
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
