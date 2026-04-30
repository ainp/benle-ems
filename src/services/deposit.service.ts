import { prisma } from "@/lib/prisma";
import type { CreateDepositInput } from "@/schemas/deposit";

/** 查询学生的定金记录（含支付信息） */
export async function getDepositsByStudent(studentId: string) {
  return prisma.deposit.findMany({
    where: { studentId },
    orderBy: { createdAt: "desc" },
    include: {
      payment: {
        select: { id: true, no: true, reviewStatus: true, payMethod: true, status: true },
      },
    },
  });
}

/** 查询学生可用定金（status=1） */
export async function getAvailableDeposits(studentId: string) {
  return prisma.deposit.findMany({
    where: { studentId, status: 1 },
    orderBy: { createdAt: "asc" },
  });
}

/** 查询单个定金详情（含支付记录） */
export async function getDepositById(id: string) {
  return prisma.deposit.findUnique({
    where: { id },
    include: {
      student: { select: { id: true, name: true } },
      campus: { select: { id: true, name: true } },
      payment: true,
    },
  });
}

/** 收取定金（创建后需要走支付流程） */
export async function createDeposit(input: CreateDepositInput, createdById?: string) {
  return prisma.deposit.create({
    data: {
      studentId: input.studentId,
      campusId: input.campusId,
      amount: input.amount,
      status: 0, // 待支付（需要通过支付流程完成）
      remark: input.remark,
      createdById,
    },
  });
}

/** 退还定金 */
export async function refundDeposit(id: string) {
  const deposit = await prisma.deposit.findUnique({ where: { id } });
  if (!deposit) throw new Error("定金记录不存在");
  if (deposit.status !== 1) throw new Error("该定金不可退还（仅可用状态可退）");

  return prisma.deposit.update({
    where: { id },
    data: { status: 3, refundedAt: new Date() },
  });
}

/** 批量抵扣定金（在创建订单时调用） */
export async function applyDeposits(depositIds: string[], orderId: string) {
  const now = new Date();
  let totalApplied = 0;

  for (const id of depositIds) {
    const deposit = await prisma.deposit.findUnique({ where: { id } });
    if (!deposit || deposit.status !== 1) continue;

    await prisma.deposit.update({
      where: { id },
      data: {
        status: 2,
        appliedOrderId: orderId,
        appliedAt: now,
      },
    });
    totalApplied += deposit.amount;
  }

  return totalApplied;
}
