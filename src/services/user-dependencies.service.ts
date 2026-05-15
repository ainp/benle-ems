import { prisma } from "@/lib/prisma";

/**
 * 用户活跃业务依赖统计
 * 用于：删除用户前阻断检查 / 转岗向导 Step 1 概览
 */
export type UserDependencyCounts = {
  leadsAsSales: number; // 作为销售顾问的活跃线索
  leadsAsTelemarketing: number; // 作为电销顾问的活跃线索
  leadsAsMarketer: number; // 作为市场顾问的活跃线索
  orders: number; // 销售员负责的未完成订单
  schedulesAsTeacher: number; // 作为主讲教师的未来排课
  schedulesAsAssistant: number; // 作为助教的未来排课
  classesAsLead: number; // 作为主讲教师的未结课班级
  classesAsAssistant: number; // 作为助教的未结课班级
  approvals: number; // 待审批的订单审批
  modifies: number; // 待审核的学员信息修改
  adjusts: number; // 待审核的课时调整
  refunds: number; // 待审批的退款
  codes: number; // 应急码管理员
  policies: number; // 启用中且需审批的优惠政策
  total: number;
};

export const DEPENDENCY_LABELS: Record<keyof Omit<UserDependencyCounts, "total">, string> = {
  leadsAsSales: "销售顾问 · 活跃线索",
  leadsAsTelemarketing: "电销顾问 · 活跃线索",
  leadsAsMarketer: "市场顾问 · 活跃线索",
  orders: "未完成订单",
  schedulesAsTeacher: "主讲教师 · 未来排课",
  schedulesAsAssistant: "助教 · 未来排课",
  classesAsLead: "主讲教师 · 未结课班级",
  classesAsAssistant: "助教 · 未结课班级",
  approvals: "待审批订单",
  modifies: "待审核信息修改",
  adjusts: "待审核课时调整",
  refunds: "待审批退款",
  codes: "应急码管理",
  policies: "需审批优惠政策",
};

export async function scanUserActiveDependencies(userId: string): Promise<UserDependencyCounts> {
  const [
    leadsAsSales,
    leadsAsTelemarketing,
    leadsAsMarketer,
    orders,
    schedulesAsTeacher,
    schedulesAsAssistant,
    classesAsLead,
    classesAsAssistant,
    approvals,
    modifies,
    adjusts,
    refunds,
    codes,
    policies,
  ] = await Promise.all([
    prisma.lead.count({ where: { salesUserId: userId, deletedAt: null } }),
    prisma.lead.count({ where: { telemarketingUserId: userId, deletedAt: null } }),
    prisma.lead.count({ where: { marketerUserId: userId, deletedAt: null } }),
    prisma.order.count({
      where: { sellerId: userId, status: { in: [0, 10] } },
    }),
    prisma.schedule.count({
      where: { status: 0, teacherId: userId, deletedAt: null },
    }),
    prisma.schedule.count({
      where: { status: 0, assistantId: userId, deletedAt: null },
    }),
    prisma.classTeacher.count({
      where: { userId, type: 1, class: { status: { in: [0, 1, 2] } } },
    }),
    prisma.classTeacher.count({
      where: { userId, type: 2, class: { status: { in: [0, 1, 2] } } },
    }),
    prisma.orderApproval.count({
      where: { approverUserId: userId, status: 1 },
    }),
    prisma.studentModifyRequest.count({
      where: { checkerId: userId, status: 1 },
    }),
    prisma.classHourAdjust.count({
      where: { checkerId: userId, status: 1 },
    }),
    prisma.refund.count({
      where: { approverId: userId, status: 0 },
    }),
    prisma.promotionCode.count({
      where: { managerId: userId },
    }),
    prisma.discountPolicy.count({
      where: { approverUserId: userId, needApproval: true, status: 1 },
    }),
  ]);

  const total =
    leadsAsSales +
    leadsAsTelemarketing +
    leadsAsMarketer +
    orders +
    schedulesAsTeacher +
    schedulesAsAssistant +
    classesAsLead +
    classesAsAssistant +
    approvals +
    modifies +
    adjusts +
    refunds +
    codes +
    policies;

  return {
    leadsAsSales,
    leadsAsTelemarketing,
    leadsAsMarketer,
    orders,
    schedulesAsTeacher,
    schedulesAsAssistant,
    classesAsLead,
    classesAsAssistant,
    approvals,
    modifies,
    adjusts,
    refunds,
    codes,
    policies,
    total,
  };
}

/** 把依赖统计格式化为人类可读的中文摘要：例如 "3 个活跃销售线索、2 个未结课班级" */
export function formatDependencySummary(counts: UserDependencyCounts): string {
  const parts: string[] = [];
  for (const [key, label] of Object.entries(DEPENDENCY_LABELS) as [
    keyof typeof DEPENDENCY_LABELS,
    string,
  ][]) {
    const n = counts[key];
    if (n > 0) parts.push(`${n} 个${label}`);
  }
  return parts.join("、");
}
