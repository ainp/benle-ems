import { meili, INDEXES } from "@/lib/meilisearch";
import { prisma } from "@/lib/prisma";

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

// ========== 搜索 ==========

/** 全局搜索（跨索引） */
export async function globalSearch(query: string, campusId?: string) {
  const filter = campusId ? `campusId = "${campusId}"` : undefined;
  const opts = { limit: 5, filter: filter || undefined };

  const [students, leads, orders] = await Promise.all([
    meili.index(INDEXES.STUDENTS).search<StudentDoc>(query, opts),
    meili.index(INDEXES.LEADS).search<LeadDoc>(query, opts),
    meili.index(INDEXES.ORDERS).search<OrderDoc>(query, opts),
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
  }]);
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
    followUpProgress: l.followUpProgress, intention: l.intention,
    channel: l.channel, createdAt: l.createdAt.getTime(),
  }]);
}
