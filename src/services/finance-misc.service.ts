import { prisma } from "@/lib/prisma";
import type {
  CreatePaymentAppInput,
  SupervisePayQueryInput,
  ReviewSuperviseInput,
  ReconciliationQueryInput,
} from "@/schemas/finance";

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
