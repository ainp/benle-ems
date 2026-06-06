import { meili, INDEXES } from "@/lib/meilisearch";
import { prisma } from "@/lib/prisma";
import type { RoleCode } from "@/lib/permissions";
import type {
  StudentDoc, LeadDoc, OrderDoc, ClassDoc, AgreementDoc, UserDoc,
  RefundDoc, DiscountPolicyDoc, CourseSkuDoc, ReconciliationDoc,
  GlobalSearchResult, BestMatch, BestMatchKind,
} from "./search-types";
import {
  toStudentDoc, toLeadDoc, toOrderDoc, toClassDoc, toAgreementDoc, toUserDoc,
  toRefundDoc, toDiscountPolicyDoc, toCourseSkuDoc, toReconciliationDoc,
} from "./search-types";

export type {
  StudentDoc, LeadDoc, OrderDoc, ClassDoc, AgreementDoc, UserDoc,
  RefundDoc, DiscountPolicyDoc, CourseSkuDoc, ReconciliationDoc,
  GlobalSearchResult, BestMatch, BestMatchKind,
};

// ========== 角色可见性配置（搜索不得宽于业务读） ==========

type IndexKey =
  | "students" | "leads" | "orders" | "classes" | "agreements" | "users"
  | "refunds" | "policies" | "skus" | "reconciliations";

const INDEX_KEYS: IndexKey[] = [
  "students", "leads", "orders", "classes", "agreements", "users",
  "refunds", "policies", "skus", "reconciliations",
];

type RoleScope = Record<IndexKey, boolean>;

/**
 * 各角色可搜索的索引集合。
 *
 * 设计原则（RBAC：搜索可见范围不得宽于业务读）：
 * - super_admin / campus_admin：全部可搜
 * - receptionist：= campus_admin − users（秘书不看员工）
 * - finance：仅看资金链相关 — orders / agreements / refunds / reconciliations
 * - sales：marketing + students + orders + agreements（leads/orders 行级仅自己名下）
 * - teacher：students / classes 两者均按 ClassStudent / ClassTeacher 行级
 */
const ROLE_SEARCH_SCOPE: Record<RoleCode, RoleScope> = {
  super_admin:  { students: true,  leads: true,  orders: true,  classes: true,  agreements: true,  users: true,  refunds: true,  policies: true,  skus: true,  reconciliations: true  },
  campus_admin: { students: true,  leads: true,  orders: true,  classes: true,  agreements: true,  users: true,  refunds: true,  policies: true,  skus: true,  reconciliations: true  },
  finance:      { students: false, leads: false, orders: true,  classes: false, agreements: true,  users: false, refunds: true,  policies: true,  skus: false, reconciliations: true  },
  receptionist: { students: true,  leads: true,  orders: true,  classes: true,  agreements: true,  users: false, refunds: true,  policies: true,  skus: true,  reconciliations: true  },
  sales:        { students: true,  leads: true,  orders: true,  classes: false, agreements: true,  users: false, refunds: false, policies: true,  skus: true,  reconciliations: false },
  teacher:      { students: true,  leads: false, orders: false, classes: true,  agreements: false, users: false, refunds: false, policies: false, skus: true,  reconciliations: false },
};

/** 合并多角色的搜索范围（取并集） */
function mergeSearchScope(roles: RoleCode[]): RoleScope {
  const scope = Object.fromEntries(INDEX_KEYS.map((k) => [k, false])) as RoleScope;
  for (const role of roles) {
    const rs = ROLE_SEARCH_SCOPE[role];
    if (!rs) continue;
    for (const k of INDEX_KEYS) scope[k] = scope[k] || rs[k];
  }
  return scope;
}

// ========== 搜索 ==========

interface SearchOptions {
  /** 校区并集（[] = 不加 campus filter，仅 super_admin 默认走此路径） */
  campusIds?: string[];
  roles?: RoleCode[];
  userId?: string;
}

const EMPTY_HITS = { hits: [], estimatedTotalHits: 0 };

/** 构造 Meilisearch 多校区 IN filter — 多值走 IN，单值走 = */
function buildCampusFilter(campusIds: string[], field = "campusId"): string | undefined {
  if (campusIds.length === 0) return undefined;
  if (campusIds.length === 1) return `${field} = "${campusIds[0]}"`;
  return `${field} IN [${campusIds.map((id) => `"${id}"`).join(", ")}]`;
}

/** 用 AND 合并多个过滤条件 */
function andFilters(...parts: Array<string | undefined>): string | undefined {
  const valid = parts.filter((p): p is string => !!p);
  if (valid.length === 0) return undefined;
  if (valid.length === 1) return valid[0];
  return valid.map((p) => `(${p})`).join(" AND ");
}

interface FilterCtx {
  campusFilter: string | undefined;
  campusIds: string[];
  isSuperAdmin: boolean;
  isPrivileged: boolean;
  hasTeacher: boolean;
  hasSales: boolean;
  userId: string | undefined;
}

interface IndexDef {
  index: string;
  buildFilter: (ctx: FilterCtx) => string | undefined;
}

/** 10 索引元数据：索引名 + 行级 filter 构造器。新增索引只需 INDEX_KEYS / ROLE_SEARCH_SCOPE / 此表三处同步。 */
const SEARCH_INDEX_DEFS: Record<IndexKey, IndexDef> = {
  students: {
    index: INDEXES.STUDENTS,
    buildFilter: (c) => (!c.isPrivileged && c.hasTeacher && c.userId)
      ? andFilters(c.campusFilter, `teacherUserIds = "${c.userId}"`)
      : c.campusFilter,
  },
  leads: {
    index: INDEXES.LEADS,
    buildFilter: (c) => (!c.isPrivileged && c.hasSales && c.userId)
      ? andFilters(c.campusFilter, `salesUserId = "${c.userId}"`)
      : c.campusFilter,
  },
  orders: {
    index: INDEXES.ORDERS,
    buildFilter: (c) => c.campusFilter,
  },
  classes: {
    index: INDEXES.CLASSES,
    buildFilter: (c) => (!c.isPrivileged && c.hasTeacher && c.userId)
      ? andFilters(c.campusFilter, `teacherUserIds = "${c.userId}"`)
      : c.campusFilter,
  },
  agreements: {
    index: INDEXES.AGREEMENTS,
    buildFilter: (c) => (!c.isPrivileged && c.hasSales && c.userId)
      ? andFilters(c.campusFilter, `salesUserId = "${c.userId}"`)
      : c.campusFilter,
  },
  // users 文档字段是 campusIds（数组）而非 campusId
  users: {
    index: INDEXES.USERS,
    buildFilter: (c) => c.isSuperAdmin ? undefined : buildCampusFilter(c.campusIds, "campusIds"),
  },
  refunds: {
    index: INDEXES.REFUNDS,
    buildFilter: (c) => c.campusFilter,
  },
  // discount_policies / course_skus 无 campusId 字段（全公司共享）
  policies: {
    index: INDEXES.DISCOUNT_POLICIES,
    buildFilter: () => undefined,
  },
  skus: {
    index: INDEXES.COURSE_SKUS,
    buildFilter: () => undefined,
  },
  reconciliations: {
    index: INDEXES.RECONCILIATIONS,
    buildFilter: (c) => c.campusFilter,
  },
};

// ========== 跨索引全局最佳匹配（鹤立鸡群判定） ==========

/**
 * 阈值由 dev Meili 实测标定（见 lessons）：
 *   "吕金鉴"→吕金鉴 0.996 / 其余"吕"前缀 ~0.33（gap 0.66，应置顶）
 *   "吕金"  →吕金鉴 0.988 / 其余 ~0.49（gap 0.50，应置顶）
 *   "吕"    →学生 0.995 / 一大片 ~0.87-0.99（中位数高、gap ~0.04，宽泛查询不置顶）
 *   "张伟"  →张伟* 学生 1.0（已在首组，gap 小、不置顶，维持现状）
 */
const BEST_SCORE_FLOOR = 0.9;     // 最佳匹配绝对分下限（near-exact）
const BEST_DOMINANCE_GAP = 0.25;  // 最高分须高出"中位数"的幅度（鹤立鸡群 vs 高分扎堆）
const BEST_CLUSTER_BAND = 0.05;   // 与最高分同档的并列项一并纳入（如同名跨类别）
const BEST_MAX = 3;

interface ScoredHit { kind: BestMatchKind; id: string; score: number }

/**
 * 从全部命中的打分池中挑出"鹤立鸡群"的最佳匹配。
 * 仅当 (1) 最高分 ≥ FLOOR 且 (2) 最高分−中位数 ≥ GAP 时才产出，避免宽泛查询误置顶。
 */
function computeBestMatches(pool: ScoredHit[]): BestMatch[] {
  if (pool.length < 2) return [];  // 单条/空：本就是第一项，无需置顶
  const scores = pool.map((p) => p.score).sort((a, b) => a - b);
  const topScore = scores[scores.length - 1];
  if (topScore < BEST_SCORE_FLOOR) return [];
  const mid = Math.floor(scores.length / 2);
  const median = scores.length % 2 ? scores[mid] : (scores[mid - 1] + scores[mid]) / 2;
  if (topScore - median < BEST_DOMINANCE_GAP) return [];  // 高分扎堆（宽泛查询）→ 不置顶
  return pool
    .filter((p) => p.score >= topScore - BEST_CLUSTER_BAND)
    .sort((a, b) => b.score - a.score)
    .slice(0, BEST_MAX)
    .map(({ kind, id, score }) => ({ kind, id, score }));
}

/** 全局搜索（跨索引，支持角色行级 + 多校区并集过滤） */
export async function globalSearch(query: string, options: SearchOptions = {}): Promise<GlobalSearchResult> {
  const { campusIds = [], roles = [], userId } = options;
  const scope = mergeSearchScope(roles);
  const isSuperAdmin = roles.includes("super_admin");
  const isPrivileged = isSuperAdmin
    || roles.includes("campus_admin")
    || roles.includes("receptionist");
  const hasTeacher = roles.includes("teacher");
  const hasSales = roles.includes("sales");

  // 非 super_admin 且 campusIds 为空 → 守卫返回空（防越权 + 防误展示）
  if (!isSuperAdmin && campusIds.length === 0) {
    return {
      students: [], leads: [], orders: [],
      classes: [], agreements: [], users: [],
      refunds: [], policies: [], skus: [], reconciliations: [],
      bestMatches: [],
      totalHits: 0,
    };
  }

  const campusFilter = buildCampusFilter(campusIds);
  const ctx: FilterCtx = { campusFilter, campusIds, isSuperAdmin, isPrivileged, hasTeacher, hasSales, userId };

  const results = await Promise.all(
    INDEX_KEYS.map((k) => {
      if (!scope[k]) return Promise.resolve(EMPTY_HITS);
      const def = SEARCH_INDEX_DEFS[k];
      return meili.index(def.index).search(query, {
        limit: 5,
        filter: def.buildFilter(ctx),
        showRankingScore: true,  // 供跨索引全局最佳匹配判定
      });
    }),
  );
  const [
    students, leads, orders, classes, agreements, users,
    refunds, policies, skus, reconciliations,
  ] = results;

  // 汇集全部命中的打分（每个 hit 带 _rankingScore），算"鹤立鸡群"的最佳匹配
  const pool: ScoredHit[] = [];
  results.forEach((r, i) => {
    const kind = INDEX_KEYS[i];
    for (const h of r.hits as Array<{ id: string; _rankingScore?: number }>) {
      pool.push({ kind, id: h.id, score: h._rankingScore ?? 0 });
    }
  });

  return {
    students: students.hits as StudentDoc[],
    leads: leads.hits as LeadDoc[],
    orders: orders.hits as OrderDoc[],
    classes: classes.hits as ClassDoc[],
    agreements: agreements.hits as AgreementDoc[],
    users: users.hits as UserDoc[],
    refunds: refunds.hits as RefundDoc[],
    policies: policies.hits as DiscountPolicyDoc[],
    skus: skus.hits as CourseSkuDoc[],
    reconciliations: reconciliations.hits as ReconciliationDoc[],
    bestMatches: computeBestMatches(pool),
    totalHits: results.reduce((s, r) => s + (r.estimatedTotalHits ?? 0), 0),
  };
}

// ========== teacher 行级派生计算（学生 → 任教教师并集） ==========

/**
 * 批量计算多个学生的 teacherUserIds。
 *
 * Why: class 文档更新会触发该班全部在读学生重算 teacherUserIds（30 学生 / 班）。
 * 单条版本会导致 N 次 classStudent.findMany，改批量后用一次 IN 查询完成。
 */
export async function computeStudentTeacherUserIdsMap(
  studentIds: string[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (studentIds.length === 0) return result;
  const rows = await prisma.classStudent.findMany({
    where: { studentId: { in: studentIds }, status: 1 },
    select: {
      studentId: true,
      class: { select: { teachers: { select: { userId: true } } } },
    },
  });
  for (const sid of studentIds) result.set(sid, []);
  for (const r of rows) {
    const existing = result.get(r.studentId) ?? [];
    for (const t of r.class.teachers) {
      if (!existing.includes(t.userId)) existing.push(t.userId);
    }
    result.set(r.studentId, existing);
  }
  return result;
}

// ========== 单条文档增量同步（fire-and-forget 包装） ==========

/** 更新单个学生文档（不存在/已删 → 从索引移除） */
export async function upsertStudentDoc(studentId: string) {
  await upsertStudentDocs([studentId]);
}

/**
 * 批量更新多个学生文档（不存在/已删 → 从索引移除）。
 *
 * Why: class 文档更新会触发该班全部在读学生重算。单条版逐个调用是 N+1
 * （N 次 findUnique + N 次 classStudent.findMany + N 次 addDocuments），
 * 批量版聚合为 1 次 findMany + 1 次教师 IN 查询 + 1 次 addDocuments。
 */
export async function upsertStudentDocs(studentIds: string[]) {
  if (studentIds.length === 0) return;
  const students = await prisma.student.findMany({
    where: { id: { in: studentIds } },
    include: { campus: { select: { id: true, name: true } } },
  });
  const aliveIds = new Set(students.filter((s) => !s.deletedAt).map((s) => s.id));
  const toDelete = studentIds.filter((id) => !aliveIds.has(id));
  if (toDelete.length > 0) {
    await meili.index(INDEXES.STUDENTS).deleteDocuments(toDelete).catch(() => {});
  }
  const aliveStudents = students.filter((s) => !s.deletedAt);
  if (aliveStudents.length === 0) return;
  const teacherMap = await computeStudentTeacherUserIdsMap(aliveStudents.map((s) => s.id));
  const docs = aliveStudents.map((s) => toStudentDoc(s, teacherMap.get(s.id) ?? []));
  await meili.index(INDEXES.STUDENTS).addDocuments(docs, { primaryKey: "id" });
}

/** 显式删除学生文档（softDelete 时调用，无需查 DB） */
export async function deleteStudentDoc(studentId: string) {
  await meili.index(INDEXES.STUDENTS).deleteDocument(studentId).catch(() => {});
}

/** 更新单个线索文档 */
export async function upsertLeadDoc(leadId: string) {
  const l = await prisma.lead.findUnique({
    where: { id: leadId },
    include: {
      student: { select: { name: true, mobile: true } },
      campus: { select: { id: true, name: true } },
    },
  });
  if (!l || l.deletedAt) {
    await meili.index(INDEXES.LEADS).deleteDocument(leadId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.LEADS).addDocuments([toLeadDoc(l)], { primaryKey: "id" });
}

/** 显式删除线索文档 */
export async function deleteLeadDoc(leadId: string) {
  await meili.index(INDEXES.LEADS).deleteDocument(leadId).catch(() => {});
}

/** 更新单个订单文档 */
export async function upsertOrderDoc(orderId: string) {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      student: { select: { name: true } },
      campus: { select: { id: true, name: true } },
    },
  });
  if (!o || o.deletedAt) {
    await meili.index(INDEXES.ORDERS).deleteDocument(orderId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.ORDERS).addDocuments([toOrderDoc(o)], { primaryKey: "id" });
}

/** 显式删除订单文档 */
export async function deleteOrderDoc(orderId: string) {
  await meili.index(INDEXES.ORDERS).deleteDocument(orderId).catch(() => {});
}

/** 更新单个班级文档（不存在/已删 → 移除）；并触发该班所有在读学生重算 teacherUserIds */
export async function upsertClassDoc(classId: string) {
  const c = await prisma.class.findUnique({
    where: { id: classId },
    include: {
      campus: { select: { name: true } },
      course: { select: { name: true } },
      teachers: { select: { userId: true } },
      classStudents: { where: { status: 1 }, select: { studentId: true } },
    },
  });
  if (!c || c.deletedAt) {
    await meili.index(INDEXES.CLASSES).deleteDocument(classId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.CLASSES).addDocuments([toClassDoc(c)], { primaryKey: "id" });

  // Why: class 删除/教师变动后该班学生 teacherUserIds 会陈旧（否则搜索仍命中已退课的教师）。
  // fire-and-forget，避免阻塞 class upsert。
  if (c.classStudents.length > 0) {
    fireSearchSync(
      `upsertStudentDocs(class:${classId})`,
      upsertStudentDocs(c.classStudents.map((cs) => cs.studentId)),
    );
  }
}

/** 显式删除班级文档（同时触发学生 teacherUserIds 重算） */
export async function deleteClassDoc(classId: string) {
  // Why: 先查再删，否则学生关联丢失后 teacherUserIds 算不出来。
  const affected = await prisma.classStudent.findMany({
    where: { classId, status: 1 },
    select: { studentId: true },
  }).catch(() => []);
  await meili.index(INDEXES.CLASSES).deleteDocument(classId).catch(() => {});
  if (affected.length > 0) {
    fireSearchSync(
      `upsertStudentDocs(deleteClass:${classId})`,
      upsertStudentDocs(affected.map((cs) => cs.studentId)),
    );
  }
}

/** 更新单个合同文档 */
export async function upsertAgreementDoc(agreementId: string) {
  const a = await prisma.agreement.findUnique({
    where: { id: agreementId },
    include: {
      order: {
        select: {
          no: true, campusId: true, sellerId: true,
          campus: { select: { name: true } },
        },
      },
    },
  });
  if (!a) {
    await meili.index(INDEXES.AGREEMENTS).deleteDocument(agreementId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.AGREEMENTS).addDocuments([toAgreementDoc(a)], { primaryKey: "id" });
}

/** 显式删除合同文档 */
export async function deleteAgreementDoc(agreementId: string) {
  await meili.index(INDEXES.AGREEMENTS).deleteDocument(agreementId).catch(() => {});
}

/** 更新单个用户文档 */
export async function upsertUserDoc(userId: string) {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      userRoles: { select: { role: { select: { code: true } } } },
      userCampuses: { select: { campusId: true } },
    },
  });
  if (!u || u.deletedAt) {
    await meili.index(INDEXES.USERS).deleteDocument(userId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.USERS).addDocuments([toUserDoc(u)], { primaryKey: "id" });
}

/** 显式删除用户文档 */
export async function deleteUserDoc(userId: string) {
  await meili.index(INDEXES.USERS).deleteDocument(userId).catch(() => {});
}

/** 更新单个退款文档 */
export async function upsertRefundDoc(refundId: string) {
  const r = await prisma.refund.findUnique({
    where: { id: refundId },
    include: {
      student: { select: { name: true } },
      campus: { select: { name: true } },
      payment: {
        select: {
          order: { select: { no: true } },
        },
      },
    },
  });
  if (!r) {
    await meili.index(INDEXES.REFUNDS).deleteDocument(refundId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.REFUNDS).addDocuments([toRefundDoc(r)], { primaryKey: "id" });
}

/** 显式删除退款文档 */
export async function deleteRefundDoc(refundId: string) {
  await meili.index(INDEXES.REFUNDS).deleteDocument(refundId).catch(() => {});
}

/** 更新单个优惠政策文档 */
export async function upsertDiscountPolicyDoc(policyId: string) {
  const p = await prisma.discountPolicy.findUnique({ where: { id: policyId } });
  if (!p) {
    await meili.index(INDEXES.DISCOUNT_POLICIES).deleteDocument(policyId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.DISCOUNT_POLICIES).addDocuments([toDiscountPolicyDoc(p)], { primaryKey: "id" });
}

/** 显式删除优惠政策文档 */
export async function deleteDiscountPolicyDoc(policyId: string) {
  await meili.index(INDEXES.DISCOUNT_POLICIES).deleteDocument(policyId).catch(() => {});
}

/** 更新单个课程 SKU 文档 */
export async function upsertCourseSkuDoc(skuId: string) {
  const s = await prisma.courseSku.findUnique({
    where: { id: skuId },
    include: { course: { select: { name: true } } },
  });
  if (!s) {
    await meili.index(INDEXES.COURSE_SKUS).deleteDocument(skuId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.COURSE_SKUS).addDocuments([toCourseSkuDoc(s)], { primaryKey: "id" });
}

/** 显式删除课程 SKU 文档 */
export async function deleteCourseSkuDoc(skuId: string) {
  await meili.index(INDEXES.COURSE_SKUS).deleteDocument(skuId).catch(() => {});
}

/** 更新单个对账文档（基于 Payment；仅 offline payment 进索引） */
export async function upsertReconciliationDoc(paymentId: string) {
  // Why: 微信/Alipay webhook 高频触发，先 select payMethod 廉价探测，
  //      命中 offline 才补全 include order JOIN，避免每次 webhook 都做一次 JOIN。
  const head = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: { payMethod: true },
  });
  if (!head || head.payMethod !== "offline") {
    await meili.index(INDEXES.RECONCILIATIONS).deleteDocument(paymentId).catch(() => {});
    return;
  }
  const p = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      order: {
        select: {
          no: true, campusId: true,
          campus: { select: { name: true } },
        },
      },
    },
  });
  if (!p) {
    await meili.index(INDEXES.RECONCILIATIONS).deleteDocument(paymentId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.RECONCILIATIONS).addDocuments([toReconciliationDoc(p)], { primaryKey: "id" });
}

/** 显式删除对账文档 */
export async function deleteReconciliationDoc(paymentId: string) {
  await meili.index(INDEXES.RECONCILIATIONS).deleteDocument(paymentId).catch(() => {});
}

// ========== fire-and-forget 包装 ==========

/** fire-and-forget 包装：失败仅 console.error，不抛出 */
export function fireSearchSync(label: string, p: Promise<unknown>) {
  p.catch((e) => {
    console.error(`[search-sync] ${label} failed:`, e);
  });
}

/** fire-and-forget 触发 refund 索引同步 */
export function fireRefundSync(label: string, refundId: string) {
  fireSearchSync(`upsertRefundDoc(${label})`, upsertRefundDoc(refundId));
}

/** fire-and-forget 触发对账索引同步（仅 offline payment 有效，service 内部 upsert 已守 payMethod） */
export function fireReconciliationSync(label: string, paymentId: string) {
  fireSearchSync(`upsertReconciliationDoc(${label})`, upsertReconciliationDoc(paymentId));
}
