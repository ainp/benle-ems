import { prisma } from "@/lib/prisma";
import type { CreateFollowUpInput } from "@/schemas/follow-up";

export async function createFollowUp(input: CreateFollowUpInput, createdById?: string) {
  return prisma.$transaction(async (tx) => {
    const now = new Date();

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

    // 同步线索：意向度 / 跟进阶段 + 看板冗余时间戳。
    // firstTouchedAt 用 updateMany + where firstTouchedAt: null 一次原子写入（仅首次命中）；
    // 其它字段（lastFollowUpAt / intention / progress）用 update 总是覆盖。
    if (input.leadId) {
      await tx.lead.updateMany({
        where: { id: input.leadId, firstTouchedAt: null },
        data: { firstTouchedAt: now },
      });
      await tx.lead.update({
        where: { id: input.leadId },
        data: {
          ...(input.intention && { intention: input.intention }),
          ...(input.followUpProgress && { followUpProgress: input.followUpProgress }),
          lastFollowUpAt: now,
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
