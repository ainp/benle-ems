import { meili, INDEXES } from "@/lib/meilisearch";
import { prisma } from "@/lib/prisma";

// ========== 索引文档类型 ==========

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

// ========== 索引初始化 ==========

/** 初始化 Meilisearch 索引和筛选/排序属性 */
export async function initSearchIndexes() {
  // 先确保索引存在并指定主键（避免多 *Id 字段导致主键推断失败）
  await Promise.all([
    meili.createIndex(INDEXES.STUDENTS, { primaryKey: "id" }).catch(() => {}),
    meili.createIndex(INDEXES.LEADS, { primaryKey: "id" }).catch(() => {}),
    meili.createIndex(INDEXES.ORDERS, { primaryKey: "id" }).catch(() => {}),
  ]);
  // 等待索引创建任务完成
  await new Promise((r) => setTimeout(r, 500));

  const studentsIndex = meili.index(INDEXES.STUDENTS);
  const leadsIndex = meili.index(INDEXES.LEADS);
  const ordersIndex = meili.index(INDEXES.ORDERS);

  await Promise.all([
    studentsIndex.updateFilterableAttributes(["campusId", "gender"]),
    studentsIndex.updateSortableAttributes(["createdAt"]),
    studentsIndex.updateSearchableAttributes(["name", "mobile", "nickname"]),
    leadsIndex.updateFilterableAttributes(["campusId", "salesUserId", "followUpProgress", "intention"]),
    leadsIndex.updateSortableAttributes(["createdAt"]),
    leadsIndex.updateSearchableAttributes(["name", "mobile"]),
    ordersIndex.updateFilterableAttributes(["campusId", "status"]),
    ordersIndex.updateSortableAttributes(["createdAt", "payPrice"]),
    ordersIndex.updateSearchableAttributes(["no", "studentName"]),
  ]);

  console.log("[Meilisearch] 索引初始化完成");
}

// ========== 数据同步 ==========

/** 全量同步学生数据到 Meilisearch */
export async function syncStudents() {
  const students = await prisma.student.findMany({
    where: { deletedAt: null },
    include: { campus: { select: { id: true, name: true } } },
  });
  const docs: StudentDoc[] = students.map((s) => ({
    id: s.id, name: s.name, mobile: s.mobile, nickname: s.nickname,
    campusId: s.campus?.id ?? null, campusName: s.campus?.name ?? null,
    gender: s.gender, createdAt: s.createdAt.getTime(),
  }));
  await meili.index(INDEXES.STUDENTS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
}

/** 全量同步线索数据 */
export async function syncLeads() {
  const leads = await prisma.lead.findMany({
    where: { deletedAt: null },
    include: {
      student: { select: { name: true, mobile: true } },
      campus: { select: { id: true, name: true } },
    },
  });
  const docs: LeadDoc[] = leads.map((l) => ({
    id: l.id, name: l.student.name, mobile: l.student.mobile,
    campusId: l.campusId, campusName: l.campus?.name ?? null,
    salesUserId: l.salesUserId,
    followUpProgress: l.followUpProgress, intention: l.intention,
    channel: l.channel, createdAt: l.createdAt.getTime(),
  }));
  await meili.index(INDEXES.LEADS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
}

/** 全量同步订单数据 */
export async function syncOrders() {
  const orders = await prisma.order.findMany({
    where: { deletedAt: null },
    include: {
      student: { select: { name: true } },
      campus: { select: { id: true, name: true } },
    },
  });
  const docs: OrderDoc[] = orders.map((o) => ({
    id: o.id, no: o.no, studentName: o.student.name,
    campusName: o.campus.name, campusId: o.campusId,
    status: o.status, payPrice: o.payPrice, createdAt: o.createdAt.getTime(),
  }));
  await meili.index(INDEXES.ORDERS).addDocuments(docs, { primaryKey: "id" });
  return docs.length;
}

/** 全量同步所有索引 */
export async function syncAll() {
  const [studentCount, leadCount, orderCount] = await Promise.all([
    syncStudents(), syncLeads(), syncOrders(),
  ]);
  return { studentCount, leadCount, orderCount };
}
