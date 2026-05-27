import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { CreateFollowUpInput } from "@/schemas/follow-up";
import { getOrgScope, type OrgScopeInput } from "@/lib/org-scope";

export async function createFollowUp(input: CreateFollowUpInput, createdById?: string) {
  // P1-8 三角校验：如果传了 leadId，必须与 studentId / campusId 一致，
  // 避免跟进记录挂错 student 或错校区导致报表口径破裂（见 audit-leads.md）
  if (input.leadId) {
    const lead = await prisma.lead.findUnique({
      where: { id: input.leadId },
      select: { studentId: true, campusId: true, deletedAt: true },
    });
    if (!lead || lead.deletedAt) throw new Error("线索不存在");
    if (lead.studentId !== input.studentId) throw new Error("线索与学生不匹配");
    if (lead.campusId !== input.campusId) throw new Error("线索与校区不匹配");
  }

  return runScopedTx(async (tx) => {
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

/** 查询沟通记录列表
 *
 * P1-5 销售视野：salesUserIdFilter 走 lead.salesUserId 而非 createdById，
 * 让销售能看到所有人对自己 lead 留的跟进（避免重复打扰客户）。
 */
export async function queryFollowUps(params: {
  studentId?: string;
  leadId?: string;
  campusId: string;
  /** sales 角色传 userId，按 lead.salesUserId 过滤；非 sales 不传 */
  salesUserIdFilter?: string;
  page: number;
  pageSize: number;
}, orgScope: OrgScopeInput) {
  const { studentId, leadId, campusId, salesUserIdFilter, page, pageSize } = params;
  const skip = (page - 1) * pageSize;

  // FollowUp 表无 organizationId 冗余列（M0.2 未加），走 student.organizationId 嵌套过滤；
  // Student 必有 organizationId 列且有索引（@@index([organizationId])）
  const scope = getOrgScope(orgScope);
  const orgIds = scope.all ? null : (scope.orgIds.length > 0 ? scope.orgIds : ["__NO_ORG__"]);

  const where = {
    campusId,
    deletedAt: null,
    ...(studentId && { studentId }),
    ...(leadId && { leadId }),
    ...(salesUserIdFilter && { lead: { salesUserId: salesUserIdFilter } }),
    ...(orgIds ? { student: { organizationId: { in: orgIds } } } : {}),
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
