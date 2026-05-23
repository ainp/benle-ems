/**
 * 小程序工作台判定 service
 * 根据当前用户的 userType / roles / DiscountPolicy.approverUserId，
 * 推导出第一个 tab 的文案 + badge + 角色化首屏类型
 */

import { prisma } from "@/lib/prisma";
import { ROLES } from "@/lib/permissions";
import { getLeadBoardCounts } from "./lead-board.service";

export type WorkbenchRole =
  | "parent"
  | "approver"
  | "teacher"
  | "finance"
  | "sales"
  | "default";

export interface WorkbenchContext {
  workbench: WorkbenchRole;
  tabLabel: string;
  badge: number;
  /** 站内消息未读数（家长走 memberUserId、员工走 userId；独立于业务 badge） */
  notificationUnread: number;
  campusNames: string[];
  studentList?: { id: string; name: string; campusName: string | null }[];
}

interface ResolveInput {
  userId: string;
  userType: "staff" | "parent";
  roles: string[];
  campusIds: string[];
  studentIds?: string[];
}

const LABEL_MAP: Record<WorkbenchRole, string> = {
  parent: "作业",
  approver: "审批",
  teacher: "作业",
  finance: "财务",
  sales: "销售",
  default: "工作台",
};

export async function resolveWorkbenchContext(input: ResolveInput): Promise<WorkbenchContext> {
  const { userId, userType, roles, campusIds, studentIds } = input;

  const notificationCountWhere = userType === "parent"
    ? { memberUserId: userId, readAt: null }
    : { userId, readAt: null };

  // ① 家长视角
  if (userType === "parent") {
    const [students, notificationUnread] = await Promise.all([
      studentIds?.length
        ? prisma.student.findMany({
            where: { id: { in: studentIds }, deletedAt: null },
            select: {
              id: true,
              name: true,
              campus: { select: { name: true } },
            },
          })
        : Promise.resolve([] as Array<{ id: string; name: string; campus: { name: string } | null }>),
      prisma.notification.count({ where: notificationCountWhere }),
    ]);
    // TODO: 引入"家长已读"标记后改算未读已批改数；当前先 0 避免数字永不归零误导用户
    return {
      workbench: "parent",
      tabLabel: LABEL_MAP.parent,
      badge: 0,
      notificationUnread,
      campusNames: Array.from(
        new Set(students.map((s) => s.campus?.name).filter((n): n is string => !!n)),
      ),
      studentList: students.map((s) => ({
        id: s.id,
        name: s.name,
        campusName: s.campus?.name ?? null,
      })),
    };
  }

  // 员工视角：并行拉「校区名称」+「是否审批人」+「站内未读」，再按分支补查 badge
  const [campuses, designatedApprover, notificationUnread] = await Promise.all([
    campusIds.length
      ? prisma.campus.findMany({
          where: { id: { in: campusIds }, deletedAt: null },
          select: { name: true },
        })
      : Promise.resolve([] as { name: string }[]),
    prisma.discountPolicy.findFirst({
      where: { approverUserId: userId, status: 1 },
      select: { id: true },
    }),
    prisma.notification.count({ where: notificationCountWhere }),
  ]);
  const campusNames = campuses.map((c) => c.name);

  // ② 审批人视角：被任意 active DiscountPolicy 指定为审批人
  if (designatedApprover) {
    const badge = await prisma.orderApproval.count({
      where: { status: 1, approverUserId: userId },
    });
    return {
      workbench: "approver",
      tabLabel: LABEL_MAP.approver,
      badge,
      notificationUnread,
      campusNames,
    };
  }

  // ③ 教师视角
  if (roles.includes(ROLES.TEACHER)) {
    const badge = await prisma.homeworkStudent.count({
      where: {
        status: 1,
        homework: { class: { teachers: { some: { userId } } } },
      },
    });
    return {
      workbench: "teacher",
      tabLabel: LABEL_MAP.teacher,
      badge,
      notificationUnread,
      campusNames,
    };
  }

  // ④ 财务视角（占位）
  if (roles.includes(ROLES.FINANCE)) {
    return {
      workbench: "finance",
      tabLabel: LABEL_MAP.finance,
      badge: 0,
      notificationUnread,
      campusNames,
    };
  }

  // ⑤ 销售视角：badge = 未跟进线索总数（自己名下，跨绑定校区求和）
  if (roles.includes(ROLES.SALES)) {
    let badge = 0;
    if (campusIds.length > 0) {
      const perCampus = await Promise.all(
        campusIds.map((cid) =>
          // M2.5 批 1：mini 端 v1 暂不做 org 边界（销售已被 salesUserId 行级过滤兜底）；批 5 统一接入
          getLeadBoardCounts({ campusId: cid, salesUserId: userId, orgScope: { orgIds: [], orgScopeAll: true } }).then((c) => c.unfollowedTotal),
        ),
      );
      badge = perCampus.reduce((a, b) => a + b, 0);
    }
    return {
      workbench: "sales",
      tabLabel: LABEL_MAP.sales,
      badge,
      notificationUnread,
      campusNames,
    };
  }

  // ⑥ 默认（super_admin/campus_admin 但未被指定为审批人 / receptionist 等）
  return {
    workbench: "default",
    tabLabel: LABEL_MAP.default,
    badge: 0,
    notificationUnread,
    campusNames,
  };
}
