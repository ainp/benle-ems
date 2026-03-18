import { meili, INDEXES } from "@/lib/meilisearch";
import { prisma } from "@/lib/prisma";
import type { RoleCode } from "@/lib/permissions";

// ========== 搜索文档类型（查询用） ==========

interface StudentDoc {
  id: string;
  name: string;
  mobile: string | null;
  nickname: string | null;
  campusId: string | null;
  campusName: string | null;
  gender: number | null;
  createdAt: number;
}

interface LeadDoc {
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

interface OrderDoc {
  id: string;
  no: string;
  studentName: string;
  campusName: string;
  campusId: string;
  status: number;
  payPrice: number;
  createdAt: number;
}

// ========== 角色可见性配置 ==========

/** 各角色可搜索的索引类型 */
const ROLE_SEARCH_SCOPE: Record<RoleCode, { students: boolean; leads: boolean; orders: boolean }> = {
  super_admin:  { students: true,  leads: true,  orders: true },
  campus_admin: { students: true,  leads: true,  orders: true },
  finance:      { students: true,  leads: false, orders: true },
  sales:        { students: true,  leads: true,  orders: false },
  teacher:      { students: true,  leads: false, orders: false },
  receptionist: { students: true,  leads: true,  orders: false },
};

/** 合并多角色的搜索范围（取并集） */
function mergeSearchScope(roles: RoleCode[]) {
  const scope = { students: false, leads: false, orders: false };
  for (const role of roles) {
    const rs = ROLE_SEARCH_SCOPE[role];
    if (rs) {
      scope.students = scope.students || rs.students;
      scope.leads = scope.leads || rs.leads;
      scope.orders = scope.orders || rs.orders;
    }
  }
  return scope;
}

// ========== 搜索 ==========

interface SearchOptions {
  campusId?: string;
  roles?: RoleCode[];
  userId?: string;
}

const EMPTY_HITS = { hits: [], estimatedTotalHits: 0 };

/** 全局搜索（跨索引，支持角色行级过滤） */
export async function globalSearch(query: string, options: SearchOptions = {}) {
  const { campusId, roles = [], userId } = options;
  const scope = mergeSearchScope(roles);
  const isSuperAdmin = roles.includes("super_admin");

  // 校区过滤条件（super_admin 按传入的 campusId 过滤，其他角色强制校区隔离）
  const campusFilter = campusId ? `campusId = "${campusId}"` : undefined;

  // 学生搜索
  const studentsPromise = scope.students
    ? meili.index(INDEXES.STUDENTS).search<StudentDoc>(query, {
        limit: 5,
        filter: campusFilter || undefined,
      })
    : Promise.resolve(EMPTY_HITS);

  // 线索搜索（sales 仅看自己的）
  let leadFilter = campusFilter;
  if (scope.leads && !isSuperAdmin && roles.includes("sales") && userId) {
    // sales 角色：校区 + salesUserId 双重过滤
    const parts: string[] = [];
    if (campusId) parts.push(`campusId = "${campusId}"`);
    parts.push(`salesUserId = "${userId}"`);
    leadFilter = parts.join(" AND ");
  }
  const leadsPromise = scope.leads
    ? meili.index(INDEXES.LEADS).search<LeadDoc>(query, {
        limit: 5,
        filter: leadFilter || undefined,
      })
    : Promise.resolve(EMPTY_HITS);

  // 订单搜索
  const ordersPromise = scope.orders
    ? meili.index(INDEXES.ORDERS).search<OrderDoc>(query, {
        limit: 5,
        filter: campusFilter || undefined,
      })
    : Promise.resolve(EMPTY_HITS);

  const [students, leads, orders] = await Promise.all([
    studentsPromise, leadsPromise, ordersPromise,
  ]);

  return {
    students: students.hits,
    leads: leads.hits,
    orders: orders.hits,
    totalHits: (students.estimatedTotalHits ?? 0) +
               (leads.estimatedTotalHits ?? 0) +
               (orders.estimatedTotalHits ?? 0),
  };
}

// ========== 单条文档更新（增量同步） ==========

/** 更新单个学生文档 */
export async function upsertStudentDoc(studentId: string) {
  const s = await prisma.student.findUnique({
    where: { id: studentId },
    include: { campus: { select: { id: true, name: true } } },
  });
  if (!s || s.deletedAt) {
    await meili.index(INDEXES.STUDENTS).deleteDocument(studentId).catch(() => {});
    return;
  }
  await meili.index(INDEXES.STUDENTS).addDocuments([{
    id: s.id, name: s.name, mobile: s.mobile,
    nickname: s.nickname,
    campusId: s.campus?.id ?? null, campusName: s.campus?.name ?? null,
    gender: s.gender, createdAt: s.createdAt.getTime(),
  }], { primaryKey: "id" });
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
  await meili.index(INDEXES.LEADS).addDocuments([{
    id: l.id, name: l.student.name, mobile: l.student.mobile,
    campusId: l.campusId, campusName: l.campus?.name ?? null,
    salesUserId: l.salesUserId,
    followUpProgress: l.followUpProgress, intention: l.intention,
    channel: l.channel, createdAt: l.createdAt.getTime(),
  }], { primaryKey: "id" });
}
