import { prisma } from "@/lib/prisma";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import type {
  CreatePaymentAppInput,
  SupervisePayQueryInput,
  ReviewSuperviseInput,
  ReconciliationQueryInput,
} from "@/schemas/finance";

// ========== 在途资金（Order.status=5）==========

/**
 * 查询在途资金看板数据
 * - 客户已支付但财务尚未完成对账（offline 凭证待审核 / 微信支付宝 T+1 结算中）
 * - 按支付方式分组：offline / wechat / alipay
 */
export async function queryInFlightSummary(orgScope: OrgScopeInput, campusId?: string) {
  const whereRaw: Record<string, unknown> = {
    status: 5,
    deletedAt: null,
  };
  if (campusId) whereRaw.campusId = campusId;
  const where = withOrgScope(whereRaw, orgScope);

  const orders = await prisma.order.findMany({
    where,
    select: {
      id: true,
      payPrice: true,
      createdAt: true,
      payTime: true,
      payment: { select: { payMethod: true, reviewStatus: true } },
    },
    orderBy: { payTime: "asc" },
  });

  // 按 payMethod 分组
  type MethodGroup = { count: number; amount: number; oldestPayTime: string | null };
  const byMethod: Record<string, MethodGroup> = {
    offline: { count: 0, amount: 0, oldestPayTime: null },
    wechat: { count: 0, amount: 0, oldestPayTime: null },
    alipay: { count: 0, amount: 0, oldestPayTime: null },
    unknown: { count: 0, amount: 0, oldestPayTime: null },
  };

  for (const o of orders) {
    const pm = o.payment?.payMethod ?? "unknown";
    const bucket = byMethod[pm] ?? byMethod.unknown;
    bucket.count++;
    bucket.amount += o.payPrice;
    const ts = (o.payTime ?? o.createdAt).toISOString();
    if (!bucket.oldestPayTime || ts < bucket.oldestPayTime) {
      bucket.oldestPayTime = ts;
    }
  }

  return {
    total: {
      count: orders.length,
      amount: orders.reduce((s, o) => s + o.payPrice, 0),
    },
    byMethod,
  };
}

// ========== 支付应用 ==========

/** 查询支付应用列表（PaymentApp 是系统级配置，不做 org 隔离 — 多 org 共享同一组渠道配置） */
export async function queryPaymentApps() {
  return prisma.paymentApp.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { campusApps: true, payments: true } },
    },
  });
}

/** 创建支付应用（仅 HQ 财务可调用，由路由层 RBAC 兜底） */
export async function createPaymentApp(input: CreatePaymentAppInput) {
  return prisma.paymentApp.create({ data: input });
}

// ========== 监管核对 ==========

/** 查询监管支付列表（按 order.organizationId nested 过滤，SupervisePay 自身无 org 列） */
export async function querySupervisePays(input: SupervisePayQueryInput, orgScope: OrgScopeInput) {
  const { campusId, checkStatus, startDate, endDate, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (campusId) where.campusId = campusId;
  if (checkStatus !== undefined) where.checkStatus = checkStatus;
  if (startDate || endDate) {
    where.createdAt = {
      ...(startDate && { gte: new Date(startDate) }),
      ...(endDate && { lte: new Date(endDate + "T23:59:59") }),
    };
  }
  // org scope 通过关联 order 过滤（SupervisePay 自身无 organizationId 列；nested 过滤走 order.organizationId）
  if (!orgScope.orgScopeAll) {
    const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
    where.order = { organizationId: { in: orgIds } };
  }

  const [data, total] = await Promise.all([
    prisma.supervisePay.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        order: { select: { id: true, no: true, student: { select: { name: true } } } },
        campus: { select: { id: true, name: true } },
      },
    }),
    prisma.supervisePay.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 审核监管支付（入口加 org 守卫；非可见 org 的记录直接拒） */
export async function reviewSupervisePay(
  id: string,
  input: ReviewSuperviseInput,
  orgScope: OrgScopeInput,
) {
  // 入口防御：SupervisePay 经 order.organizationId 反查
  const sp = await prisma.supervisePay.findFirst({
    where: {
      id,
      ...(orgScope.orgScopeAll
        ? {}
        : {
            order: {
              organizationId: {
                in: orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"],
              },
            },
          }),
    },
    select: { id: true },
  });
  if (!sp) throw new Error("监管支付记录不存在");

  return prisma.supervisePay.update({
    where: { id },
    data: {
      checkStatus: input.checkStatus,
      checkComments: input.checkComments,
      checker: input.checker,
      checkTime: new Date(),
    },
  });
}

// ========== 对账 ==========

/**
 * 查询对账记录（渠道方账单镜像，按 channel + 时间窗口检索）
 *
 * Why no org filter: ReconciliationRecord 无 org/campus 关联（按 tradeNo/orderNo 索引），
 * 是渠道方账单的原始镜像。M2.5 暂不强制过滤，仅 HQ 财务可访问该端点（permission=finance:read
 * + 实际页面在 superAdmin/financeOnly sidebar 入口下）。M2.6 灰度 RLS 后需要补 org 映射或
 * 拆 tradeNo → Payment 反查走严格过滤。
 */
export async function queryReconciliations(input: ReconciliationQueryInput) {
  const { channel, startDate, endDate, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { hidden: false };
  if (channel) where.channel = channel;
  if (startDate || endDate) {
    where.finishTime = {
      ...(startDate && { gte: new Date(startDate) }),
      ...(endDate && { lte: new Date(endDate + "T23:59:59") }),
    };
  }

  const [data, total] = await Promise.all([
    prisma.reconciliationRecord.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { finishTime: "desc" },
    }),
    prisma.reconciliationRecord.count({ where }),
  ]);

  return { data, total, page, pageSize };
}
