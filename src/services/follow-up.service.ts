import { prisma } from "@/lib/prisma";
import type { CreateFollowUpInput } from "@/schemas/follow-up";

/** 创建沟通记录 */
export async function createFollowUp(input: CreateFollowUpInput, createdById?: string) {
  return prisma.$transaction(async (tx) => {
    // 创建沟通记录
    const followUp = await tx.followUp.create({
      data: {
        studentId: input.studentId,
        leadId: input.leadId || null,
        campusId: input.campusId,
        contactType: input.contactType,
        intention: input.intention,
        followUpProgress: input.followUpProgress,
        detail: input.detail,
        result: input.result,
        followTime: input.followTime ? new Date(input.followTime) : null,
        booked: input.booked,
        noticeTime: input.noticeTime ? new Date(input.noticeTime) : null,
        remark: input.remark,
        createdById,
      },
    });

    // 同步更新线索的意向度和跟进阶段
    if (input.leadId && (input.intention || input.followUpProgress)) {
      await tx.lead.update({
        where: { id: input.leadId },
        data: {
          ...(input.intention && { intention: input.intention }),
          ...(input.followUpProgress && { followUpProgress: input.followUpProgress }),
        },
      });
    }

    return followUp;
  });
}

/** 查询沟通记录列表 */
export async function queryFollowUps(params: {
  studentId?: string;
  leadId?: string;
  campusId: string;
  createdById?: string;
  page: number;
  pageSize: number;
}) {
  const { studentId, leadId, campusId, createdById, page, pageSize } = params;
  const skip = (page - 1) * pageSize;

  const where = {
    campusId,
    deletedAt: null,
    ...(studentId && { studentId }),
    ...(leadId && { leadId }),
    ...(createdById && { createdById }),
  };

  const [data, total] = await Promise.all([
    prisma.followUp.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        createdByUser: { select: { id: true, nickname: true } },
      },
    }),
    prisma.followUp.count({ where }),
  ]);

  return { data, total, page, pageSize };
}
