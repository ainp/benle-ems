import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { CreateLeadInput, UpdateLeadInput, LeadQueryInput } from "@/schemas/lead";
import { findDuplicateStudentInCampus } from "@/services/student.service";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import {
  upsertLeadDoc,
  deleteLeadDoc,
  upsertStudentDoc,
  fireSearchSync,
} from "./search.service";

/** 创建线索（同时创建学生） */
export async function createLead(input: CreateLeadInput, createdById?: string) {
  const trimmedName = input.studentName.trim();
  if (!trimmedName) throw new Error("学生姓名不能为空");

  // 同校区重名校验（统一走 student.service 的校验逻辑）
  const dup = await findDuplicateStudentInCampus(input.campusId, trimmedName);
  if (dup) {
    throw new Error(
      `该校区已存在同名学生「${dup.name}」${dup.mobile ? `（手机号 ${dup.mobile}）` : ""}，请核对后再操作`,
    );
  }

  const lead = await runScopedTx(async (tx) => {
    // 1. 创建学生
    const student = await tx.student.create({
      data: {
        name: trimmedName,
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
    return tx.lead.create({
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
  });
  fireSearchSync("student:from-lead-create", upsertStudentDoc(lead.studentId));
  fireSearchSync("lead:create", upsertLeadDoc(lead.id));
  return lead;
}

/** 查询线索列表（分页 + 搜索） */
export async function queryLeads(input: LeadQueryInput, orgScope: OrgScopeInput) {
  const { campusId, page, pageSize, keyword, followUpProgress, salesUserId, channel } = input;
  const skip = (page - 1) * pageSize;

  const where = withOrgScope({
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
  }, orgScope);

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
export async function getLeadById(id: string, orgScope: OrgScopeInput) {
  return prisma.lead.findFirst({
    where: withOrgScope({ id, deletedAt: null }, orgScope),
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
export async function updateLead(id: string, input: UpdateLeadInput, orgScope: OrgScopeInput) {
  // 学生改名时同校区重名校验
  if (input.studentName) {
    const trimmedName = input.studentName.trim();
    if (!trimmedName) throw new Error("学生姓名不能为空");
    const lead = await prisma.lead.findFirst({
      where: withOrgScope({ id, deletedAt: null }, orgScope),
      select: { campusId: true, studentId: true, student: { select: { name: true } } },
    });
    if (lead?.campusId && trimmedName.toLowerCase() !== (lead.student?.name ?? "").toLowerCase()) {
      const dup = await findDuplicateStudentInCampus(lead.campusId, trimmedName, lead.studentId);
      if (dup) {
        throw new Error(
          `该校区已存在同名学生「${dup.name}」${dup.mobile ? `（手机号 ${dup.mobile}）` : ""}，请核对后再操作`,
        );
      }
    }
    input = { ...input, studentName: trimmedName };
  }

  const updated = await runScopedTx(async (tx) => {
    // P0/P1 defense-in-depth：事务内 findFirst(withOrgScope) 同步验所有权
    const lead = await tx.lead.findFirst({ where: withOrgScope({ id, deletedAt: null }, orgScope) });
    if (!lead) throw new Error("线索不存在");

    // P1-9 终态守卫：已成交(5)/无效(6)/流失(7) 不可改回 0-4
    // 防止 KPI 失真、订单与 lead 状态对不上（见 audit-leads.md）
    if (
      input.followUpProgress !== undefined &&
      [5, 6, 7].includes(lead.followUpProgress) &&
      input.followUpProgress < 5
    ) {
      throw new Error(`线索已处于终态（${lead.followUpProgress}），不可改回进行中`);
    }

    // 更新学生基础信息（lead.studentId 同 org，事务内 by id 安全；DB 一致性由 createLead 保证）
    if (input.studentName || input.studentMobile !== undefined || input.studentGender || input.studentBirthday) {
      // P2 defense-in-depth：student.update 改 updateMany + withOrgScope 兜底，防 lead/student org 漂移
      const stuUpd = await tx.student.updateMany({
        where: withOrgScope({ id: lead.studentId, deletedAt: null }, orgScope),
        data: {
          ...(input.studentName && { name: input.studentName }),
          ...(input.studentMobile !== undefined && { mobile: input.studentMobile || null }),
          ...(input.studentGender && { gender: input.studentGender }),
          ...(input.studentBirthday && { birthday: new Date(input.studentBirthday) }),
        },
      });
      if (stuUpd.count === 0) throw new Error("学生不存在或不在可见范围");
    }

    // 更新线索（事务内已校验，by id 安全；同时保留 updateMany defense-in-depth 风险更低）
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
  fireSearchSync("lead:update", upsertLeadDoc(id));
  if (input.studentName || input.studentMobile !== undefined) {
    fireSearchSync("student:from-lead-update", upsertStudentDoc(updated.studentId));
  }
  return updated;
}

/** 删除线索（软删除） */
export async function deleteLead(id: string, orgScope: OrgScopeInput) {
  // P0/P1 原子化：updateMany + withOrgScope 一条 SQL 完成删除条件 + 写入，无 TOCTOU 窗口
  const result = await prisma.lead.updateMany({
    where: withOrgScope({ id, deletedAt: null }, orgScope),
    data: { deletedAt: new Date() },
  });
  if (result.count === 0) throw new Error("线索不存在");
  fireSearchSync("lead:delete", deleteLeadDoc(id));
  return { id, deletedAt: new Date() };
}
