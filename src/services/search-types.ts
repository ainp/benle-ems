// 搜索文档类型 + Prisma 行 → Doc 纯函数 mapper（sync / upsert 两端共用）

export interface StudentDoc {
  id: string;
  name: string;
  mobile: string | null;
  nickname: string | null;
  campusId: string | null;
  campusName: string | null;
  gender: number | null;
  createdAt: number;
  teacherUserIds: string[];
}

export interface LeadDoc {
  id: string;
  name: string;
  mobile: string | null;
  campusId: string;
  campusName: string | null;
  salesUserId: string | null;
  followUpProgress: number;
  intention: number;
  channel: string | null;
  createdAt: number;
}

export interface OrderDoc {
  id: string;
  no: string;
  studentName: string;
  campusName: string;
  campusId: string;
  status: number;
  payPrice: number;
  createdAt: number;
}

export interface ClassDoc {
  id: string;
  no: string;
  name: string;
  courseName: string | null;
  campusId: string;
  campusName: string;
  season: string | null;
  seasonYear: number | null;
  status: number;
  teacherUserIds: string[];
  createdAt: number;
}

export interface AgreementDoc {
  id: string;
  agreementNo: string;
  studentName: string | null;
  parentName: string | null;
  parentMobile: string | null;
  orderId: string;
  orderNo: string | null;
  campusId: string | null;
  campusName: string | null;
  status: number;
  salesUserId: string | null;
  createdAt: number;
}

export interface UserDoc {
  id: string;
  username: string;
  nickname: string;
  mobile: string | null;
  email: string | null;
  status: number;
  campusIds: string[];
  roleCodes: string[];
  createdAt: number;
}

export interface RefundDoc {
  id: string;
  no: string;
  reason: string | null;
  studentName: string | null;
  orderNo: string | null;
  campusId: string | null;
  campusName: string | null;
  refundType: number;
  refundPrice: number;
  approvalStatus: number;
  status: number;
  createdAt: number;
}

export interface DiscountPolicyDoc {
  id: string;
  name: string;
  description: string | null;
  type: number;
  scope: number;
  businessType: string;
  status: number;
  createdAt: number;
}

export interface CourseSkuDoc {
  id: string;
  name: string | null;
  courseName: string;
  period: number;
  price: number | null;
  priceB: number | null;
  status: number;
  seasonality: string;
  kind: string;
  isAnnualPlan: boolean;
  createdAt: number;
}

export interface ReconciliationDoc {
  id: string;
  no: string;
  channelOrderNo: string | null;
  orderNo: string | null;
  campusId: string | null;
  campusName: string | null;
  status: number;
  reviewStatus: number;
  payMethod: string | null;
  price: number;
  createdAt: number;
}

/** 跨索引全局最佳匹配的实体类别（= 前端 GlobalSearchResult 数组键） */
export type BestMatchKind =
  | "students" | "leads" | "orders" | "classes" | "agreements" | "users"
  | "refunds" | "policies" | "skus" | "reconciliations";

/**
 * 跨索引全局最佳匹配（按 Meilisearch `_rankingScore` 计算）。
 *
 * Why: 10 个索引各自取 top5、前端按固定类别顺序平铺渲染，会把精确匹配
 *      （如员工"吕金鉴" score≈0.996）埋在前置类别的弱匹配（"吕"前缀学生 score≈0.33）之下。
 *      仅当某项「鹤立鸡群」时产出，供前端置顶 + 受控高亮（回车直达）；
 *      "吕"/"张伟"这类宽泛查询（高分扎堆、无明显赢家）不产出，保留分组浏览。
 */
export interface BestMatch {
  kind: BestMatchKind;
  id: string;
  score: number;
}

export interface GlobalSearchResult {
  students: StudentDoc[];
  leads: LeadDoc[];
  orders: OrderDoc[];
  classes: ClassDoc[];
  agreements: AgreementDoc[];
  users: UserDoc[];
  refunds: RefundDoc[];
  policies: DiscountPolicyDoc[];
  skus: CourseSkuDoc[];
  reconciliations: ReconciliationDoc[];
  /** 跨索引全局最佳匹配（鹤立鸡群时非空，最多 3 条；宽泛查询为 []） */
  bestMatches: BestMatch[];
  totalHits: number;
}

// ========== Prisma 行 → Doc 纯函数 mapper ==========
// 输入类型用 structural typing — Prisma include 返回的对象只要字段子集匹配即可

export function toStudentDoc(
  s: {
    id: string; name: string; mobile: string | null; nickname: string | null;
    campus: { id: string; name: string } | null;
    gender: number | null; createdAt: Date;
  },
  teacherUserIds: string[],
): StudentDoc {
  return {
    id: s.id, name: s.name, mobile: s.mobile, nickname: s.nickname,
    campusId: s.campus?.id ?? null, campusName: s.campus?.name ?? null,
    gender: s.gender, createdAt: s.createdAt.getTime(),
    teacherUserIds,
  };
}

export function toLeadDoc(l: {
  id: string;
  student: { name: string; mobile: string | null };
  campusId: string;
  campus: { id: string; name: string } | null;
  salesUserId: string | null;
  followUpProgress: number;
  intention: number;
  channel: string | null;
  createdAt: Date;
}): LeadDoc {
  return {
    id: l.id, name: l.student.name, mobile: l.student.mobile,
    campusId: l.campusId, campusName: l.campus?.name ?? null,
    salesUserId: l.salesUserId,
    followUpProgress: l.followUpProgress, intention: l.intention,
    channel: l.channel, createdAt: l.createdAt.getTime(),
  };
}

export function toOrderDoc(o: {
  id: string; no: string;
  student: { name: string };
  campus: { id: string; name: string };
  campusId: string;
  status: number; payPrice: number; createdAt: Date;
}): OrderDoc {
  return {
    id: o.id, no: o.no, studentName: o.student.name,
    campusName: o.campus.name, campusId: o.campusId,
    status: o.status, payPrice: o.payPrice, createdAt: o.createdAt.getTime(),
  };
}

export function toClassDoc(c: {
  id: string; no: string; name: string;
  course: { name: string } | null;
  campusId: string;
  campus: { name: string };
  season: string | null; seasonYear: number | null;
  status: number;
  teachers: { userId: string }[];
  createdAt: Date;
}): ClassDoc {
  return {
    id: c.id, no: c.no, name: c.name,
    courseName: c.course?.name ?? null,
    campusId: c.campusId, campusName: c.campus.name,
    season: c.season, seasonYear: c.seasonYear,
    status: c.status,
    teacherUserIds: c.teachers.map((t) => t.userId),
    createdAt: c.createdAt.getTime(),
  };
}

export function toAgreementDoc(a: {
  id: string; agreementNo: string;
  studentName: string | null; parentName: string | null; parentMobile: string | null;
  orderId: string;
  order: {
    no: string; campusId: string; sellerId: string | null;
    campus: { name: string };
  };
  status: number; createdAt: Date;
}): AgreementDoc {
  return {
    id: a.id, agreementNo: a.agreementNo,
    studentName: a.studentName, parentName: a.parentName, parentMobile: a.parentMobile,
    orderId: a.orderId, orderNo: a.order.no,
    campusId: a.order.campusId, campusName: a.order.campus.name,
    status: a.status,
    salesUserId: a.order.sellerId,
    createdAt: a.createdAt.getTime(),
  };
}

export function toUserDoc(u: {
  id: string; username: string; nickname: string;
  mobile: string | null; email: string | null;
  status: number; createdAt: Date;
  userRoles: { role: { code: string } }[];
  userCampuses: { campusId: string }[];
}): UserDoc {
  return {
    id: u.id,
    username: u.username,
    nickname: u.nickname,
    mobile: u.mobile,
    email: u.email,
    status: u.status,
    campusIds: u.userCampuses.map((c) => c.campusId),
    roleCodes: u.userRoles.map((r) => r.role.code),
    createdAt: u.createdAt.getTime(),
  };
}

export function toRefundDoc(r: {
  id: string; no: string; reason: string | null;
  student: { name: string } | null;
  campus: { name: string } | null;
  payment: { order: { no: string } | null } | null;
  campusId: string | null;
  refundType: number; refundPrice: number;
  approvalStatus: number; status: number;
  createdAt: Date;
}): RefundDoc {
  return {
    id: r.id, no: r.no, reason: r.reason,
    studentName: r.student?.name ?? null,
    orderNo: r.payment?.order?.no ?? null,
    campusId: r.campusId, campusName: r.campus?.name ?? null,
    refundType: r.refundType, refundPrice: r.refundPrice,
    approvalStatus: r.approvalStatus, status: r.status,
    createdAt: r.createdAt.getTime(),
  };
}

export function toDiscountPolicyDoc(p: {
  id: string; name: string; description: string | null;
  type: number; scope: number; businessType: string;
  status: number; createdAt: Date;
}): DiscountPolicyDoc {
  return {
    id: p.id, name: p.name, description: p.description,
    type: p.type, scope: p.scope, businessType: p.businessType,
    status: p.status,
    createdAt: p.createdAt.getTime(),
  };
}

export function toCourseSkuDoc(s: {
  id: string; name: string | null;
  course: { name: string };
  period: number; price: number | null; priceB: number | null;
  status: number; seasonality: string; kind: string;
  isAnnualPlan: boolean; createdAt: Date;
}): CourseSkuDoc {
  return {
    id: s.id, name: s.name, courseName: s.course.name,
    period: s.period, price: s.price, priceB: s.priceB,
    status: s.status, seasonality: s.seasonality, kind: s.kind,
    isAnnualPlan: s.isAnnualPlan,
    createdAt: s.createdAt.getTime(),
  };
}

export function toReconciliationDoc(p: {
  id: string; no: string;
  channelOrderNo: string | null;
  order: {
    no: string; campusId: string;
    campus: { name: string };
  } | null;
  status: number; reviewStatus: number;
  payMethod: string | null; price: number;
  createdAt: Date;
}): ReconciliationDoc {
  return {
    id: p.id, no: p.no,
    channelOrderNo: p.channelOrderNo,
    orderNo: p.order?.no ?? null,
    campusId: p.order?.campusId ?? null,
    campusName: p.order?.campus?.name ?? null,
    status: p.status, reviewStatus: p.reviewStatus,
    payMethod: p.payMethod, price: p.price,
    createdAt: p.createdAt.getTime(),
  };
}
