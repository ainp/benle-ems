import { prisma } from "@/lib/prisma";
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
export async function queryInFlightSummary(campusId?: string) {
  const where: Record<string, unknown> = {
    status: 5,
    deletedAt: null,
  };
  if (campusId) where.campusId = campusId;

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

/** 查询支付应用列表 */
export async function queryPaymentApps() {
  return prisma.paymentApp.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { campusApps: true, payments: true } },
    },
  });
}

/** 创建支付应用 */
export async function createPaymentApp(input: CreatePaymentAppInput) {
  return prisma.paymentApp.create({ data: input });
}

// ========== 监管核对 ==========

/** 查询监管支付列表 */
export async function querySupervisePays(input: SupervisePayQueryInput) {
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

/** 审核监管支付 */
export async function reviewSupervisePay(id: string, input: ReviewSuperviseInput) {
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

/** 查询对账记录 */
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
