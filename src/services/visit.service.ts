import { prisma } from "@/lib/prisma";
import type { CreateVisitInput } from "@/schemas/visit";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";

/** 创建到访记录 */
export async function createVisit(input: CreateVisitInput, createdById?: string) {
  return prisma.visit.create({
    data: {
      studentId: input.studentId,
      leadId: input.leadId || null,
      campusId: input.campusId,
      visitedTime: new Date(input.visitedTime),
      startTime: input.startTime ? new Date(input.startTime) : null,
      endTime: input.endTime ? new Date(input.endTime) : null,
      validTurn: input.validTurn,
      questionnaire: input.questionnaire ?? undefined,
      parentName: input.parentName,
      parentRelation: input.parentRelation,
      parentProfession: input.parentProfession,
      remark: input.remark,
      createdById,
    },
  });
}

/** 查询到访记录列表 */
export async function queryVisits(params: {
  studentId?: string;
  leadId?: string;
  campusId: string;
  createdById?: string;
  page: number;
  pageSize: number;
}, orgScope: OrgScopeInput) {
  const { studentId, leadId, campusId, createdById, page, pageSize } = params;
  const skip = (page - 1) * pageSize;

  const where = withOrgScope({
    campusId,
    deletedAt: null,
    ...(studentId && { studentId }),
    ...(leadId && { leadId }),
    ...(createdById && { createdById }),
  }, orgScope);

  const [data, total] = await Promise.all([
    prisma.visit.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        createdByUser: { select: { id: true, nickname: true } },
      },
    }),
    prisma.visit.count({ where }),
  ]);

  return { data, total, page, pageSize };
}
