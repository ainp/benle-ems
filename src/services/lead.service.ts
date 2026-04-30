import { prisma } from "@/lib/prisma";
import type { CreateLeadInput, UpdateLeadInput, LeadQueryInput } from "@/schemas/lead";

/** 创建线索（同时创建学生） */
export async function createLead(input: CreateLeadInput, createdById?: string) {
  return prisma.$transaction(async (tx) => {
    // 1. 创建学生
    const student = await tx.student.create({
      data: {
        name: input.studentName,
        mobile: input.studentMobile || null,
        gender: input.studentGender,
        birthday: input.studentBirthday ? new Date(input.studentBirthday) : null,
        campusId: input.campusId,
      },
    });

    // 2. 创建学生详情表
    await tx.studentDetail.create({
      data: { studentId: student.id },
    });

    // 3. 创建线索
    const lead = await tx.lead.create({
      data: {
        studentId: student.id,
        campusId: input.campusId,
        channel: input.channel,
        channelDetail: input.channelDetail,
        salesUserId: input.salesUserId || null,
        telemarketingUserId: input.telemarketingUserId || null,
        marketerUserId: input.marketerUserId || null,
        remark: input.remark,
        createdById,
      },
      include: {
        student: true,
        campus: { select: { id: true, name: true } },
        salesUser: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      },
    });

    return lead;
  });
}

/** 查询线索列表（分页 + 搜索） */
export async function queryLeads(input: LeadQueryInput) {
  const { campusId, page, pageSize, keyword, followUpProgress, salesUserId, channel } = input;
  const skip = (page - 1) * pageSize;

  const where = {
    campusId,
    deletedAt: null,
    ...(followUpProgress !== undefined && { followUpProgress }),
    ...(salesUserId && { salesUserId }),
    ...(channel && { channel }),
    ...(keyword && {
      student: {
        OR: [
          { name: { contains: keyword, mode: "insensitive" as const } },
          { mobile: { contains: keyword } },
        ],
      },
    }),
  };

  const [data, total] = await Promise.all([
    prisma.lead.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true, mobile: true, gender: true, birthday: true } },
        campus: { select: { id: true, name: true } },
        salesUser: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
        telemarketingUser: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
        marketerUser: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      },
    }),
    prisma.lead.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 获取线索详情 */
export async function getLeadById(id: string) {
  return prisma.lead.findFirst({
    where: { id, deletedAt: null },
    include: {
      student: true,
      campus: { select: { id: true, name: true } },
      salesUser: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      telemarketingUser: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      marketerUser: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      followUps: { orderBy: { createdAt: "desc" }, take: 20 },
      visits: { orderBy: { createdAt: "desc" }, take: 20 },
      referrals: true,
    },
  });
}

/** 更新线索 */
export async function updateLead(id: string, input: UpdateLeadInput) {
  return prisma.$transaction(async (tx) => {
    const lead = await tx.lead.findFirst({ where: { id, deletedAt: null } });
    if (!lead) throw new Error("线索不存在");

    // 更新学生基础信息
    if (input.studentName || input.studentMobile !== undefined || input.studentGender || input.studentBirthday) {
      await tx.student.update({
        where: { id: lead.studentId },
        data: {
          ...(input.studentName && { name: input.studentName }),
          ...(input.studentMobile !== undefined && { mobile: input.studentMobile || null }),
          ...(input.studentGender && { gender: input.studentGender }),
          ...(input.studentBirthday && { birthday: new Date(input.studentBirthday) }),
        },
      });
    }

    // 更新线索
    return tx.lead.update({
      where: { id },
      data: {
        ...(input.channel !== undefined && { channel: input.channel }),
        ...(input.channelDetail !== undefined && { channelDetail: input.channelDetail }),
        ...(input.followUpProgress !== undefined && { followUpProgress: input.followUpProgress }),
        ...(input.intention !== undefined && { intention: input.intention }),
        ...(input.achievementStatus !== undefined && { achievementStatus: input.achievementStatus }),
        ...(input.salesUserId !== undefined && { salesUserId: input.salesUserId || null }),
        ...(input.telemarketingUserId !== undefined && { telemarketingUserId: input.telemarketingUserId || null }),
        ...(input.marketerUserId !== undefined && { marketerUserId: input.marketerUserId || null }),
        ...(input.remark !== undefined && { remark: input.remark }),
      },
      include: {
        student: true,
        campus: { select: { id: true, name: true } },
        salesUser: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      },
    });
  });
}

/** 删除线索（软删除） */
export async function deleteLead(id: string) {
  return prisma.lead.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
