import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import {
  scanUserActiveDependencies,
  DEPENDENCY_LABELS,
  type UserDependencyCounts,
} from "./user-dependencies.service";

export type TransferMode = "single" | "per_type" | "disable_only";
/** reassign = 仅业务转移，user 继续启用；offboard = 离职（停用+解绑微信+软删） */
export type TransferAction = "reassign" | "offboard";

type DepKey = keyof Omit<UserDependencyCounts, "total">;

export type TransferPlan = {
  action: TransferAction;
  mode: TransferMode;
  toUserId?: string; // single 模式必传
  perType?: Partial<Record<DepKey, string>>; // per_type 模式
  /** 跳过接收人角色校验（B9 跨角色场景，需用户在 UI 显式确认） */
  force?: boolean;
};

/** 各业务对应的合法接收人角色集合（接收人需至少持有其中一个） */
const ROLES_FOR_DEP: Record<DepKey, string[]> = {
  leadsAsSales: ["sales", "campus_admin", "super_admin"],
  leadsAsTelemarketing: ["sales", "campus_admin", "super_admin"],
  leadsAsMarketer: ["sales", "campus_admin", "super_admin"],
  orders: ["sales", "campus_admin", "super_admin"],
  schedulesAsTeacher: ["teacher", "campus_admin", "super_admin"],
  schedulesAsAssistant: ["teacher", "campus_admin", "super_admin"],
  classesAsLead: ["teacher", "campus_admin", "super_admin"],
  classesAsAssistant: ["teacher", "campus_admin", "super_admin"],
  approvals: ["campus_admin", "finance", "super_admin"],
  modifies: ["campus_admin", "super_admin"],
  adjusts: ["campus_admin", "super_admin"],
  refunds: ["finance", "campus_admin", "super_admin"],
  codes: ["campus_admin", "super_admin"],
  policies: ["super_admin", "campus_admin"],
};

/**
 * 归一化用户 ID：trim 后空串视为「未指定」(undefined)。
 * 客户端不可信——空字符串绝不能流入 successorUserId（会触发 users_successorUserId_fkey）。
 */
function normalizeUserId(v: string | undefined | null): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

/**
 * 归一化整个 plan：toUserId / perType 各值的空白串统一抹成 undefined，下游逻辑只需判 undefined。
 * 【必须在路由权限校验之前调用】——否则路由用未 trim 的带空格 ID 做 campus_admin 校区边界校验，
 * findMany 查不到（id 带空格不匹配）→ 校验空跑放行，而 executeTransfer 再 trim 出真实用户 →
 * 绕过校区边界把业务转给管辖外的人（Codex stop-time review）。
 */
export function normalizePlan(plan: TransferPlan): TransferPlan {
  const next: TransferPlan = { ...plan, toUserId: normalizeUserId(plan.toUserId) };
  if (plan.perType) {
    const cleaned: Partial<Record<DepKey, string>> = {};
    for (const [k, v] of Object.entries(plan.perType) as [DepKey, string | undefined][]) {
      const id = normalizeUserId(v);
      if (id) cleaned[k] = id;
    }
    next.perType = cleaned;
  }
  return next;
}

export type TransferDetail = { toUserId: string; count: number };

export type TransferResult = {
  totalAffected: number;
  details: Partial<Record<DepKey, TransferDetail>>;
  transferLogId: string;
  primarySuccessorId: string | null;
};

/** 候选接收人：默认同角色 + 校区有交集 + 活跃；includeOtherRoles=true 时去掉角色限制（B9 跨角色） */
export async function getEligibleSuccessors(fromUserId: string, includeOtherRoles = false) {
  const fromUser = await prisma.user.findUnique({
    where: { id: fromUserId },
    include: {
      userRoles: { include: { role: { select: { code: true } } } },
      userCampuses: { select: { campusId: true } },
    },
  });
  if (!fromUser) {
    return { fromUserRoles: [], fromUserCampusIds: [], candidates: [] };
  }
  const fromRoleCodes = fromUser.userRoles.map((ur) => ur.role.code);
  const campusIds = fromUser.userCampuses.map((uc) => uc.campusId);

  if (campusIds.length === 0) {
    return { fromUserRoles: fromRoleCodes, fromUserCampusIds: campusIds, candidates: [] };
  }

  const where: Record<string, unknown> = {
    id: { not: fromUserId },
    deletedAt: null,
    status: 1,
    userCampuses: { some: { campusId: { in: campusIds } } },
  };
  // 默认仅同角色；includeOtherRoles=true 时返回校区内全部活跃用户
  if (!includeOtherRoles && fromRoleCodes.length > 0) {
    where.userRoles = { some: { role: { code: { in: fromRoleCodes } } } };
  }

  const candidates = await prisma.user.findMany({
    where,
    select: {
      id: true,
      nickname: true,
      username: true,
      userRoles: { include: { role: { select: { code: true, name: true } } } },
      userCampuses: { include: { campus: { select: { id: true, name: true } } } },
    },
    orderBy: { nickname: "asc" },
  });

  return {
    fromUserRoles: fromRoleCodes,
    fromUserCampusIds: campusIds,
    candidates: candidates.map((c) => ({
      id: c.id,
      nickname: c.nickname,
      username: c.username,
      roleCodes: c.userRoles.map((ur) => ur.role.code),
      roleNames: c.userRoles.map((ur) => ur.role.name),
      campuses: c.userCampuses.map((uc) => ({ id: uc.campus.id, name: uc.campus.name })),
    })),
  };
}

/** 校验 plan 完整性 + 接收人有效性 */
async function validatePlan(
  fromUserId: string,
  plan: TransferPlan,
  counts: UserDependencyCounts,
): Promise<void> {
  if (plan.action !== "reassign" && plan.action !== "offboard") {
    throw new Error("action 必须是 reassign 或 offboard");
  }
  // 转岗必须有业务转移：人没走、不能"空转"
  if (plan.action === "reassign" && counts.total === 0) {
    throw new Error("无业务可转，无需转岗");
  }
  // 转岗时不允许 disable_only 模式（disable_only 等价于离职）
  if (plan.action === "reassign" && plan.mode === "disable_only") {
    throw new Error("转岗必须指定接收人，不能使用 disable_only 模式");
  }
  if (plan.mode === "disable_only") {
    if (counts.total > 0) {
      throw new Error("该用户有未完成业务，必须选择转移模式（single 或 per_type）");
    }
    return;
  }

  if (plan.mode === "single") {
    // plan 已归一化（空白 toUserId → undefined），且 executeTransfer 已对「无业务+无接收人」
    // 的 single/per_type 退化为 disable_only。走到这里仍是 single 即代表确有接收人或确有业务。
    if (counts.total > 0 && !plan.toUserId) {
      throw new Error("single 模式必须指定 toUserId");
    }
    if (plan.toUserId === fromUserId) throw new Error("接收人不能是自己");
  }

  if (plan.mode === "per_type") {
    for (const [key, label] of Object.entries(DEPENDENCY_LABELS) as [DepKey, string][]) {
      if (counts[key] > 0 && !plan.perType?.[key]) {
        throw new Error(`per_type 模式下"${label}"缺少接收人`);
      }
      if (plan.perType?.[key] === fromUserId) throw new Error("接收人不能是自己");
    }
  }

  // 收集所有目标接收人，校验存在 + 活跃
  const targets = new Set<string>();
  if (plan.mode === "single" && plan.toUserId) targets.add(plan.toUserId);
  if (plan.mode === "per_type") {
    for (const v of Object.values(plan.perType ?? {})) {
      if (v) targets.add(v);
    }
  }
  if (targets.size === 0) return;

  const found = await prisma.user.findMany({
    where: { id: { in: [...targets] }, deletedAt: null, status: 1 },
    select: {
      id: true,
      nickname: true,
      userRoles: { include: { role: { select: { code: true } } } },
    },
  });
  if (found.length !== targets.size) {
    throw new Error("存在不存在或已停用的接收人");
  }

  // 接收人角色校验（B9 跨角色场景前端会带 force=true 显式跳过）
  if (!plan.force) {
    const userRoleMap = new Map(
      found.map((u) => [u.id, { nickname: u.nickname, codes: u.userRoles.map((r) => r.role.code) }]),
    );
    for (const [key, label] of Object.entries(DEPENDENCY_LABELS) as [DepKey, string][]) {
      if (counts[key] === 0) continue;
      const recipientId = resolveSuccessor(plan, key, counts[key]);
      if (!recipientId) continue;
      const info = userRoleMap.get(recipientId);
      if (!info) continue;
      const required = ROLES_FOR_DEP[key];
      if (!required.some((r) => info.codes.includes(r))) {
        throw new Error(
          `接收人「${info.nickname}」角色不匹配「${label}」（要求 ${required.join(" / ")}），如需跨角色转移请勾选"跨角色"开关`,
        );
      }
    }
  }
}

/** 解析某类业务的接收人 ID */
function resolveSuccessor(plan: TransferPlan, key: DepKey, count: number): string | null {
  if (count === 0) return null;
  if (plan.mode === "single") return plan.toUserId ?? null;
  if (plan.mode === "per_type") return plan.perType?.[key] ?? null;
  return null;
}

/** 计算主接班人（用于 user.successorUserId 字段） */
function computePrimarySuccessor(
  plan: TransferPlan,
  details: Partial<Record<DepKey, TransferDetail>>,
): string | null {
  // 用 normalizeUserId 收口空白串：?? 拦不住 ""，曾导致 successorUserId="" 触发 FK。
  if (plan.mode === "single") return normalizeUserId(plan.toUserId) ?? null;
  if (plan.mode === "disable_only") return null;
  // per_type：取出现次数最多的接收人
  const tally: Record<string, number> = {};
  for (const d of Object.values(details)) {
    const id = normalizeUserId(d?.toUserId);
    if (id) tally[id] = (tally[id] ?? 0) + 1;
  }
  const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  return sorted[0]?.[0] ?? null;
}

/**
 * 执行转岗：事务性更新所有未完成业务的责任人 + 写转岗日志 + 停用原用户
 */
export async function executeTransfer(
  fromUserId: string,
  rawPlan: TransferPlan,
  operatorId: string,
): Promise<TransferResult> {
  const counts = await scanUserActiveDependencies(fromUserId);

  // 归一化：把客户端可能传来的空白接收人统一抹成 undefined。
  let plan = normalizePlan(rawPlan);
  // 退化：无业务可转 + 未指定任何接收人时，single/per_type 一律退化为 disable_only。
  // 这是防御陈旧/异常客户端发来 {mode:"single", toUserId:""} 的兜底——既不写空串触发
  // users_successorUserId_fkey，也不报错挡住本就该成功的「无业务离职」（与弹窗「无业务转移」语义一致）。
  if (
    counts.total === 0 &&
    plan.mode !== "disable_only" &&
    !plan.toUserId &&
    Object.keys(plan.perType ?? {}).length === 0
  ) {
    plan = { ...plan, mode: "disable_only" };
  }

  await validatePlan(fromUserId, plan, counts);

  // M2.6 阶段 3：跨 org 转岗事务（updateMany 扫全租户）。bypass 由入口 route 注入，
  // 此处仅把裸 prisma.$transaction 收敛到 runScopedTx（走无 hook 的 prismaTxBase，flag-off 等价）。
  const result = await runScopedTx(async (tx) => {
    const details: Partial<Record<DepKey, TransferDetail>> = {};
    let total = 0;

    // Lead（按 3 类身份独立转移）
    {
      const to = resolveSuccessor(plan, "leadsAsSales", counts.leadsAsSales);
      if (to) {
        const r = await tx.lead.updateMany({
          where: { salesUserId: fromUserId, deletedAt: null },
          data: { salesUserId: to },
        });
        if (r.count > 0) { details.leadsAsSales = { toUserId: to, count: r.count }; total += r.count; }
      }
    }
    {
      const to = resolveSuccessor(plan, "leadsAsTelemarketing", counts.leadsAsTelemarketing);
      if (to) {
        const r = await tx.lead.updateMany({
          where: { telemarketingUserId: fromUserId, deletedAt: null },
          data: { telemarketingUserId: to },
        });
        if (r.count > 0) { details.leadsAsTelemarketing = { toUserId: to, count: r.count }; total += r.count; }
      }
    }
    {
      const to = resolveSuccessor(plan, "leadsAsMarketer", counts.leadsAsMarketer);
      if (to) {
        const r = await tx.lead.updateMany({
          where: { marketerUserId: fromUserId, deletedAt: null },
          data: { marketerUserId: to },
        });
        if (r.count > 0) { details.leadsAsMarketer = { toUserId: to, count: r.count }; total += r.count; }
      }
    }

    // Order.sellerId（未完成订单）
    {
      const to = resolveSuccessor(plan, "orders", counts.orders);
      if (to) {
        const r = await tx.order.updateMany({
          where: { sellerId: fromUserId, status: { in: [0, 10] } },
          data: { sellerId: to },
        });
        if (r.count > 0) {
          details.orders = { toUserId: to, count: r.count };
          total += r.count;
        }
      }
    }

    // Schedule.teacherId（未来排课，主讲）
    {
      const to = resolveSuccessor(plan, "schedulesAsTeacher", counts.schedulesAsTeacher);
      if (to) {
        const r = await tx.schedule.updateMany({
          where: { teacherId: fromUserId, status: 0 },
          data: { teacherId: to },
        });
        if (r.count > 0) { details.schedulesAsTeacher = { toUserId: to, count: r.count }; total += r.count; }
      }
    }
    // Schedule.assistantId（未来排课，助教）
    {
      const to = resolveSuccessor(plan, "schedulesAsAssistant", counts.schedulesAsAssistant);
      if (to) {
        const r = await tx.schedule.updateMany({
          where: { assistantId: fromUserId, status: 0 },
          data: { assistantId: to },
        });
        if (r.count > 0) { details.schedulesAsAssistant = { toUserId: to, count: r.count }; total += r.count; }
      }
    }

    // ClassTeacher 主讲（type=1）— 需处理 (classId,userId) 唯一约束
    const transferClassTeacher = async (
      depKey: "classesAsLead" | "classesAsAssistant",
      classTeacherType: 1 | 2,
      depCount: number,
    ) => {
      const to = resolveSuccessor(plan, depKey, depCount);
      if (!to) return;
      const cts = await tx.classTeacher.findMany({
        where: { userId: fromUserId, type: classTeacherType, class: { status: { in: [0, 1, 2] } } },
      });
      let c = 0;
      for (const ct of cts) {
        const existing = await tx.classTeacher.findUnique({
          where: { classId_userId: { classId: ct.classId, userId: to } },
        });
        if (existing) {
          // 接收人已在该班 → 删原；如果接收人当前 type 不同，升级为新 type 取较高的（主讲优先）
          await tx.classTeacher.delete({ where: { id: ct.id } });
          if (existing.type !== classTeacherType && classTeacherType === 1) {
            await tx.classTeacher.update({ where: { id: existing.id }, data: { type: 1 } });
          }
        } else {
          await tx.classTeacher.update({ where: { id: ct.id }, data: { userId: to } });
        }
        c += 1;
      }
      if (c > 0) { details[depKey] = { toUserId: to, count: c }; total += c; }
    };
    await transferClassTeacher("classesAsLead", 1, counts.classesAsLead);
    await transferClassTeacher("classesAsAssistant", 2, counts.classesAsAssistant);

    // OrderApproval (status=1)
    {
      const to = resolveSuccessor(plan, "approvals", counts.approvals);
      if (to) {
        const r = await tx.orderApproval.updateMany({
          where: { approverUserId: fromUserId, status: 1 },
          data: { approverUserId: to },
        });
        if (r.count > 0) {
          details.approvals = { toUserId: to, count: r.count };
          total += r.count;
        }
      }
    }

    // StudentModifyRequest (status=1)
    {
      const to = resolveSuccessor(plan, "modifies", counts.modifies);
      if (to) {
        const r = await tx.studentModifyRequest.updateMany({
          where: { checkerId: fromUserId, status: 1 },
          data: { checkerId: to },
        });
        if (r.count > 0) {
          details.modifies = { toUserId: to, count: r.count };
          total += r.count;
        }
      }
    }

    // ClassHourAdjust (status=1)
    {
      const to = resolveSuccessor(plan, "adjusts", counts.adjusts);
      if (to) {
        const r = await tx.classHourAdjust.updateMany({
          where: { checkerId: fromUserId, status: 1 },
          data: { checkerId: to },
        });
        if (r.count > 0) {
          details.adjusts = { toUserId: to, count: r.count };
          total += r.count;
        }
      }
    }

    // Refund.approverId (status=0 待审批)
    {
      const to = resolveSuccessor(plan, "refunds", counts.refunds);
      if (to) {
        const r = await tx.refund.updateMany({
          where: { approverId: fromUserId, status: 0 },
          data: { approverId: to },
        });
        if (r.count > 0) {
          details.refunds = { toUserId: to, count: r.count };
          total += r.count;
        }
      }
    }

    // PromotionCode.managerId
    {
      const to = resolveSuccessor(plan, "codes", counts.codes);
      if (to) {
        const r = await tx.promotionCode.updateMany({
          where: { managerId: fromUserId },
          data: { managerId: to },
        });
        if (r.count > 0) {
          details.codes = { toUserId: to, count: r.count };
          total += r.count;
        }
      }
    }

    // DiscountPolicy.approverUserId
    {
      const to = resolveSuccessor(plan, "policies", counts.policies);
      if (to) {
        const r = await tx.discountPolicy.updateMany({
          where: { approverUserId: fromUserId, needApproval: true, status: 1 },
          data: { approverUserId: to },
        });
        if (r.count > 0) {
          details.policies = { toUserId: to, count: r.count };
          total += r.count;
        }
      }
    }

    const primarySuccessorId = computePrimarySuccessor(plan, details);

    const log = await tx.userTransfer.create({
      data: {
        fromUserId,
        operatorId,
        mode: plan.mode,
        action: plan.action,
        details: details as object,
        totalAffected: total,
      },
    });

    if (plan.action === "offboard") {
      // 离职：停用 + 软删（partial unique 释放 username）+ 写接班人 + 解绑微信 + 强制下线
      await tx.user.update({
        where: { id: fromUserId },
        data: {
          status: 0,
          deletedAt: new Date(),
          successorUserId: primarySuccessorId,
          credentialVersion: { increment: 1 },
          wechatUnionId: null,
          wechatMpOpenId: null,
          wechatMiniOpenId: null,
        },
      });
      // 撤销机构成员身份：离职者不再是任何 Organization 的成员。否则残留在总部/加盟商成员列表，
      // 且离职账号仍带 hq_* scopeRole 经 getEffectiveRoles 投影授予权限（安全隐患）。
      // 与「解绑微信」同属离职清理；hq_admin「最后一条」守卫不适用（离职清理优先，
      // super_admin 仍经 roles.includes 兜底 orgScopeAll，不依赖 hq_admin scopeRole）。
      await tx.userOrganization.deleteMany({ where: { userId: fromUserId } });
    } else {
      // 转岗：仅刷新权限缓存（强制重新登录拿新角色），保留 status/deletedAt/微信绑定
      await tx.user.update({
        where: { id: fromUserId },
        data: { credentialVersion: { increment: 1 } },
      });
    }

    return {
      totalAffected: total,
      details,
      transferLogId: log.id,
      primarySuccessorId: plan.action === "offboard" ? primarySuccessorId : null,
    };
  });

  return result;
}
