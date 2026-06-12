import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { Prisma } from "@prisma/client";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import { signAttachments, signAttachmentUrl, signContentUrls } from "@/lib/qiniu";
import type { SaveAnnotationInput } from "@/schemas/homework";
import {
  notifyHomeworkAssigned,
  notifyHomeworkSubmitted,
  notifyHomeworkGraded,
} from "./homework-notification.service";

/** 入口守卫：homework.classId 必须在可见 org，否则抛错 */
async function assertHomeworkOrgAccess(homeworkId: string, orgScope: OrgScopeInput): Promise<void> {
  if (orgScope.orgScopeAll) return;
  const hw = await prisma.homework.findFirst({
    where: withOrgScope({ id: homeworkId }, orgScope),
    select: { id: true },
  });
  if (!hw) throw new Error("作业不存在");
}

/** 入口守卫：classId 必须在可见 org（用于 createHomework 等以 classId 入参的场景） */
async function assertClassOrgAccess(classId: string, orgScope: OrgScopeInput): Promise<void> {
  if (orgScope.orgScopeAll) return;
  const cls = await prisma.class.findFirst({
    where: withOrgScope({ id: classId }, orgScope),
    select: { id: true },
  });
  if (!cls) throw new Error("班级不存在");
}

// ======================== 类型定义 ========================

export interface CreateHomeworkInput {
  classId: string;
  creatorId: string;
  scheduleId?: string;
  title: string;
  content?: string;
  contentFormat?: number; // 1=纯文本 2=JSON blocks
  expiryDate?: string;    // ISO date string
  requireImage?: boolean;
  requireAudio?: boolean;
  requireVideo?: boolean;
  status?: number;        // 0=草稿 1=已发布，默认 1
  studentIds?: string[];  // 指定学生，不传则全班
  attachments?: AttachmentInput[];
}

export interface UpdateHomeworkInput {
  title?: string;
  content?: string;
  contentFormat?: number;
  expiryDate?: string | null;
  requireImage?: boolean;
  requireAudio?: boolean;
  requireVideo?: boolean;
  status?: number;
  scheduleId?: string;
  studentIds?: string[];
  attachments?: AttachmentInput[];
}

export interface AttachmentInput {
  type: string;       // image / audio / video / file
  fileName: string;
  fileKey: string;
  fileUrl: string;
  fileSize: number;
  mimeType: string;
  duration?: number;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
  sort?: number;
}

export interface SubmitHomeworkInput {
  attachments: AttachmentInput[];
}

export interface GradeSubmissionInput {
  score?: number;
  feedback?: string;
}

// ======================== 作业 CRUD ========================

/** 创建作业（事务：作业 + 指定学生 + 附件）— 入口加 class org 守卫 */
export async function createHomework(input: CreateHomeworkInput, orgScope: OrgScopeInput) {
  await assertClassOrgAccess(input.classId, orgScope);

  const { studentIds, attachments, expiryDate, ...data } = input;

  const result = await runScopedTx(async (tx) => {
    const homework = await tx.homework.create({
      data: {
        ...data,
        status: data.status ?? 1,
        contentFormat: data.contentFormat ?? 1,
        expiryDate: expiryDate ? new Date(expiryDate) : undefined,
      },
    });

    // 指定学生：如果传了 studentIds 则只给指定学生；否则给全班在读学生
    // 安全收口：指定学生必须是本班在读成员，外部/他班（含跨 org）学生静默剔除
    const classActiveIds = await getClassActiveStudentIds(tx, input.classId);
    const targetStudentIds = studentIds?.length
      ? studentIds.filter((sid) => classActiveIds.includes(sid))
      : classActiveIds;

    if (targetStudentIds.length > 0) {
      await tx.homeworkStudent.createMany({
        data: targetStudentIds.map((studentId) => ({
          homeworkId: homework.id,
          studentId,
        })),
      });
    }

    // 附件
    if (attachments?.length) {
      await tx.homeworkAttachment.createMany({
        data: attachments.map((a, i) => ({
          homeworkId: homework.id,
          ...a,
          sort: a.sort ?? i,
        })),
      });
    }

    return homework;
  });

  // 已发布的作业异步通知家长
  if ((input.status ?? 1) === 1) {
    void notifyHomeworkAssigned(result.id);
  }

  return result;
}

/** 更新作业（入口加 org 守卫） */
export async function updateHomework(
  id: string,
  input: UpdateHomeworkInput,
  orgScope: OrgScopeInput,
) {
  await assertHomeworkOrgAccess(id, orgScope);

  const { attachments, expiryDate, studentIds, ...data } = input;

  return runScopedTx(async (tx) => {
    const homework = await tx.homework.update({
      where: { id },
      data: {
        ...data,
        ...(expiryDate !== undefined && {
          expiryDate: expiryDate ? new Date(expiryDate) : null,
        }),
      },
    });

    // 更新学生列表：删除被移除的、新增被添加的（保留已提交的记录）
    if (studentIds !== undefined) {
      // 安全收口：新增对象必须是本班在读成员，外部/他班（含跨 org）学生静默剔除
      const classActiveIds = await getClassActiveStudentIds(tx, homework.classId);
      const allowedIds = studentIds.filter((sid) => classActiveIds.includes(sid));

      const existing = await tx.homeworkStudent.findMany({
        where: { homeworkId: id },
        select: { studentId: true, status: true },
      });
      const existingIds = new Set(existing.map((e) => e.studentId));
      const targetIds = new Set(allowedIds);

      // 删除不再需要的（仅删除未提交的，已提交/已批改的保留）
      const toRemove = existing
        .filter((e) => !targetIds.has(e.studentId) && e.status === 0)
        .map((e) => e.studentId);
      if (toRemove.length > 0) {
        await tx.homeworkStudent.deleteMany({
          where: { homeworkId: id, studentId: { in: toRemove } },
        });
      }

      // 新增
      const toAdd = allowedIds.filter((sid) => !existingIds.has(sid));
      if (toAdd.length > 0) {
        await tx.homeworkStudent.createMany({
          data: toAdd.map((studentId) => ({ homeworkId: id, studentId })),
        });
      }
    }

    // 替换附件：全删后重建
    if (attachments !== undefined) {
      await tx.homeworkAttachment.deleteMany({
        where: { homeworkId: id },
      });
      if (attachments.length > 0) {
        await tx.homeworkAttachment.createMany({
          data: attachments.map((a, i) => ({
            homeworkId: id,
            ...a,
            sort: a.sort ?? i,
          })),
        });
      }
    }

    return homework;
  });
}

/** 硬删除作业（含 R2 文件清理）— 入口加 org 守卫 */
export async function deleteHomework(id: string, orgScope: OrgScopeInput) {
  await assertHomeworkOrgAccess(id, orgScope);

  const { deleteFile } = await import("./upload.service");

  // 先查出所有需要删除的 R2 文件 key
  const attachments = await prisma.homeworkAttachment.findMany({
    where: {
      OR: [
        { homeworkId: id },
        { hwStudent: { homeworkId: id } },
      ],
    },
    select: { id: true, fileKey: true },
  });

  // 事务内删除数据库记录
  await runScopedTx(async (tx) => {
    // 删除学生提交的附件
    await tx.homeworkAttachment.deleteMany({
      where: { hwStudent: { homeworkId: id } },
    });
    // 删除作业内容附件
    await tx.homeworkAttachment.deleteMany({
      where: { homeworkId: id },
    });
    // 删除学生分配记录
    await tx.homeworkStudent.deleteMany({
      where: { homeworkId: id },
    });
    // 删除作业本身
    await tx.homework.delete({
      where: { id },
    });
  });

  // 异步删除 R2 文件（不阻塞响应）
  for (const att of attachments) {
    if (att.fileKey) {
      deleteFile(att.fileKey).catch((e) => {
        console.error(`[homework] 删除 R2 文件失败: ${att.fileKey}`, e);
      });
    }
  }
}

/** 查询班级作业列表（入口加 class org 守卫） */
export async function queryHomeworks(
  classId: string,
  orgScope: OrgScopeInput,
  page = 1,
  pageSize = 20,
  status?: number,
) {
  // 入口守卫：班级不在可见 org → 返回空（与 schedule.queries.queryHomeworks 一致，查询出口不抛错）
  if (!orgScope.orgScopeAll) {
    const cls = await prisma.class.findFirst({
      where: withOrgScope({ id: classId }, orgScope),
      select: { id: true },
    });
    if (!cls) return { data: [], total: 0, page, pageSize };
  }

  const skip = (page - 1) * pageSize;
  const where: Prisma.HomeworkWhereInput = { classId };
  if (status !== undefined) where.status = status;

  const [data, total] = await Promise.all([
    prisma.homework.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        creator: { select: { id: true, nickname: true } },
        schedule: { select: { id: true, scheduleDate: true, startTime: true } },
        attachments: { where: { homeworkId: { not: undefined } }, orderBy: { sort: "asc" } },
        _count: { select: { students: true } },
      },
    }),
    prisma.homework.count({ where }),
  ]);

  // 统计已提交 / 已批改数
  const homeworkIds = data.map((h) => h.id);
  const statusCounts = homeworkIds.length > 0
    ? await prisma.homeworkStudent.groupBy({
        by: ["homeworkId", "status"],
        where: { homeworkId: { in: homeworkIds } },
        _count: true,
      })
    : [];

  const countMap = new Map<string, { submitted: number; graded: number }>();
  for (const row of statusCounts) {
    const entry = countMap.get(row.homeworkId) ?? { submitted: 0, graded: 0 };
    if (row.status === 1) entry.submitted = row._count;
    if (row.status === 2) entry.graded = row._count;
    countMap.set(row.homeworkId, entry);
  }

  // 获取每个作业的学生 ID 列表（编辑模式回显用）
  const studentIdMap = new Map<string, string[]>();
  if (homeworkIds.length > 0) {
    const hwStudents = await prisma.homeworkStudent.findMany({
      where: { homeworkId: { in: homeworkIds } },
      select: { homeworkId: true, studentId: true },
    });
    for (const hs of hwStudents) {
      const list = studentIdMap.get(hs.homeworkId) ?? [];
      list.push(hs.studentId);
      studentIdMap.set(hs.homeworkId, list);
    }
  }

  const enriched = data.map((h) => ({
    ...h,
    content: signContentUrls(h.content) ?? null,
    attachments: signAttachments(h.attachments),
    submittedCount: countMap.get(h.id)?.submitted ?? 0,
    gradedCount: countMap.get(h.id)?.graded ?? 0,
    studentIds: studentIdMap.get(h.id) ?? [],
  }));

  return { data: enriched, total, page, pageSize };
}

/** 获取作业详情（入口加 org 守卫） */
export async function getHomeworkDetail(id: string, orgScope: OrgScopeInput) {
  const homework = await prisma.homework.findFirst({
    where: withOrgScope({ id }, orgScope),
    include: {
      creator: { select: { id: true, nickname: true } },
      class: { select: { id: true, name: true, no: true } },
      schedule: { select: { id: true, scheduleDate: true, startTime: true } },
      attachments: { where: { homeworkId: { not: undefined } }, orderBy: { sort: "asc" } },
      students: {
        include: {
          student: { select: { id: true, name: true, mobile: true } },
          attachments: { orderBy: { sort: "asc" } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!homework) return null;
  // 出口统一把 content/fileUrl 中的 /api/file/{key} 转为七牛 CDN 签名 URL，客户端可直连
  return {
    ...homework,
    content: signContentUrls(homework.content) ?? null,
    attachments: signAttachments(homework.attachments),
    students: homework.students.map((s) => ({
      ...s,
      content: signContentUrls(s.content) ?? null,
      attachments: signAttachments(s.attachments),
    })),
  };
}

// ======================== 学生提交 ========================

/** 学生提交作业 */
export async function submitHomework(
  homeworkId: string,
  studentId: string,
  input: SubmitHomeworkInput,
) {
  const { attachments } = input;

  const result = await runScopedTx(async (tx) => {
    // upsert：如果老师预先分配了学生，这里更新；否则创建
    const hwStudent = await tx.homeworkStudent.upsert({
      where: { homeworkId_studentId: { homeworkId, studentId } },
      create: {
        homeworkId,
        studentId,
        submitted: true,
        submittedAt: new Date(),
        status: 1,
      },
      update: {
        submitted: true,
        submittedAt: new Date(),
        status: 1,
      },
    });

    // 替换学生附件
    if (attachments !== undefined) {
      await tx.homeworkAttachment.deleteMany({
        where: { hwStudentId: hwStudent.id },
      });
      if (attachments.length > 0) {
        await tx.homeworkAttachment.createMany({
          data: attachments.map((a, i) => ({
            hwStudentId: hwStudent.id,
            ...a,
            sort: a.sort ?? i,
          })),
        });
      }
    }

    return hwStudent;
  });

  // 异步通知老师：学生已提交
  void notifyHomeworkSubmitted(homeworkId, studentId);

  return result;
}

// ======================== 批改 ========================

/** 批改学生作业（入口加 org 守卫） */
export async function gradeSubmission(
  homeworkId: string,
  studentId: string,
  input: GradeSubmissionInput,
  gradedBy: string,
  orgScope: OrgScopeInput,
) {
  await assertHomeworkOrgAccess(homeworkId, orgScope);

  const result = await prisma.homeworkStudent.update({
    where: { homeworkId_studentId: { homeworkId, studentId } },
    data: {
      score: input.score,
      feedback: input.feedback,
      gradedAt: new Date(),
      gradedBy,
      status: 2,
    },
  });

  // 异步通知家长：批改完成
  void notifyHomeworkGraded(homeworkId, studentId);

  return result;
}

/** 保存批注：矢量 JSON + 合成 PNG 双轨（家长看合成图，教师可二次编辑矢量）— 入口加 org 守卫 */
export async function saveAnnotation(
  attachmentId: string,
  input: SaveAnnotationInput,
  orgScope: OrgScopeInput,
) {
  // 入口守卫：附件所属作业的 class 必须在可见 org
  if (!orgScope.orgScopeAll) {
    const att = await prisma.homeworkAttachment.findFirst({
      where: {
        id: attachmentId,
        OR: [
          { homework: withOrgScope({}, orgScope) },
          { hwStudent: { homework: withOrgScope({}, orgScope) } },
        ],
      },
      select: { id: true },
    });
    if (!att) throw new Error("附件不存在");
  }

  return prisma.homeworkAttachment.update({
    where: { id: attachmentId },
    data: {
      annotations: JSON.stringify(input.annotations),
      annotatedFileKey: input.annotatedFileKey,
      annotatedFileUrl: input.annotatedFileUrl,
    },
  });
}

export async function getAttachmentForAnnotate(attachmentId: string, orgScope: OrgScopeInput) {
  const a = await prisma.homeworkAttachment.findFirst({
    where: orgScope.orgScopeAll
      ? { id: attachmentId }
      : {
          id: attachmentId,
          OR: [
            { homework: withOrgScope({}, orgScope) },
            { hwStudent: { homework: withOrgScope({}, orgScope) } },
          ],
        },
    select: {
      id: true, fileUrl: true, width: true, height: true,
      annotations: true, annotatedFileUrl: true, annotatedFileKey: true,
    },
  });
  if (!a) return null;
  return {
    ...a,
    fileUrl: signAttachmentUrl(a.fileUrl),
    annotatedFileUrl: a.annotatedFileUrl ? signAttachmentUrl(a.annotatedFileUrl) : null,
  };
}

/** 行级权限：当前 userId 必须是该附件所属班级的在册教师，否则抛错 */
export async function assertTeacherOwnsAttachment(attachmentId: string, userId: string) {
  const att = await prisma.homeworkAttachment.findUnique({
    where: { id: attachmentId },
    select: {
      id: true,
      hwStudent: {
        select: {
          homework: {
            select: {
              id: true,
              classId: true,
              class: {
                select: {
                  teachers: { select: { userId: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!att) throw new Error("附件不存在");
  const cls = att.hwStudent?.homework?.class;
  if (!cls) throw new Error("附件未关联学生提交");
  const isTeacher = cls.teachers.some((t) => t.userId === userId);
  if (!isTeacher) throw new Error("非本班教师，无权批注");
  return att;
}

/**
 * 教师行级校验：userId 必须是 homework 所属班级的教师。
 *
 * 与 assertTeacherOwnsAttachment 同链路，但入口是 homeworkId（批改/看提交场景）。
 * 调用方在非特权角色（isPrivilegedForRowFilter=false）时调用；特权角色由调用方放行。
 */
export async function assertTeacherOwnsHomework(homeworkId: string, userId: string) {
  const hw = await prisma.homework.findUnique({
    where: { id: homeworkId },
    select: {
      id: true,
      class: { select: { teachers: { select: { userId: true } } } },
    },
  });
  if (!hw) throw new Error("作业不存在");
  const isTeacher = hw.class?.teachers.some((t) => t.userId === userId) ?? false;
  if (!isTeacher) throw new Error("非本班教师，无权操作该作业");
  return hw;
}

/**
 * 教师行级校验：userId 必须是 classId 班级的在册教师。
 *
 * 与 assertTeacherOwnsHomework 同链路，但入口是 classId（作业列表查询场景）。
 * queryHomeworks 仅做 org 过滤，缺本班教师校验 → 同 org 内任意非特权员工可传任意 classId
 * 读他班作业列表。调用方在非特权角色（isPrivilegedForRowFilter=false）时调用；特权角色放行。
 */
export async function assertTeacherOwnsClass(classId: string, userId: string) {
  const cls = await prisma.class.findUnique({
    where: { id: classId },
    select: { teachers: { select: { userId: true } } },
  });
  if (!cls) throw new Error("班级不存在");
  const isTeacher = cls.teachers.some((t) => t.userId === userId);
  if (!isTeacher) throw new Error("非本班教师，无权查看该班作业");
  return cls;
}

/**
 * 校验 studentId 是 homework 所属班级的在读学生（status=1）。
 *
 * 家长侧：仅"自己孩子属于我"（assertParentOwnsStudent）不够——还须该孩子在该作业的班级，
 * 否则家长拿任意 homeworkId 即可读到非本班作业内容、或给孩子注入跨班提交（Codex 复审 P1）。
 * 与 getClassActiveStudentIds 同口径用 classStudent.status=1。
 */
export async function assertStudentInHomeworkClass(homeworkId: string, studentId: string) {
  const hw = await prisma.homework.findUnique({
    where: { id: homeworkId },
    select: { classId: true },
  });
  if (!hw?.classId) throw new Error("作业不存在");
  const enrolled = await prisma.classStudent.findFirst({
    where: { classId: hw.classId, studentId, status: 1 },
    select: { id: true },
  });
  if (!enrolled) throw new Error("该学生不属于此作业班级");
}

// ======================== 学生视角查询 ========================

/** 查询某学生的作业列表（家长/小程序用） */
export async function getStudentHomeworks(
  studentId: string,
  page = 1,
  pageSize = 20,
) {
  const skip = (page - 1) * pageSize;
  const where: Prisma.HomeworkStudentWhereInput = { studentId };

  const [data, total] = await Promise.all([
    prisma.homeworkStudent.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        homework: {
          select: {
            id: true,
            title: true,
            content: true,
            contentFormat: true,
            expiryDate: true,
            status: true,
            createdAt: true,
            class: { select: { id: true, name: true } },
            creator: { select: { id: true, nickname: true } },
            attachments: { orderBy: { sort: "asc" } },
          },
        },
        attachments: { orderBy: { sort: "asc" } },
      },
    }),
    prisma.homeworkStudent.count({ where }),
  ]);

  // 出口签名：作业内容 + 作业附件 + 我的提交附件 + 我的提交内容
  const signed = data.map((hs) => ({
    ...hs,
    content: signContentUrls(hs.content) ?? null,
    homework: {
      ...hs.homework,
      content: signContentUrls(hs.homework.content) ?? null,
      attachments: signAttachments(hs.homework.attachments),
    },
    attachments: signAttachments(hs.attachments),
  }));

  return { data: signed, total, page, pageSize };
}

// ======================== 内部辅助 ========================

/** 获取班级在读学生 ID 列表 */
async function getClassActiveStudentIds(
  tx: Prisma.TransactionClient,
  classId: string,
): Promise<string[]> {
  const enrollments = await tx.classStudent.findMany({
    where: { classId, status: 1 },
    select: { studentId: true },
  });
  return enrollments.map((e) => e.studentId);
}
