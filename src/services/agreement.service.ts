import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import type {
  CreateAgreementInput,
  AgreementQueryInput,
} from "@/schemas/promotion";

// ========== 合同 ==========

/** 生成合同编号 */
function generateAgreementNo(): string {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `AG${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

/** 创建合同 */
export async function createAgreement(input: CreateAgreementInput) {
  const { formDataJson, ...rest } = input;
  return prisma.agreement.create({
    data: {
      ...rest,
      agreementNo: generateAgreementNo(),
      status: 0,
      ...(formDataJson !== undefined ? { formDataJson: formDataJson as Prisma.InputJsonValue } : {}),
    },
  });
}

/** 查询合同 */
export async function queryAgreements(input: AgreementQueryInput) {
  const { orderId, status, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (orderId) where.orderId = orderId;
  if (status !== undefined) where.status = status;

  const [data, total] = await Promise.all([
    prisma.agreement.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        order: {
          select: {
            id: true,
            no: true,
            student: { select: { name: true } },
            campus: { select: { name: true } },
          },
        },
      },
    }),
    prisma.agreement.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 签署合同 */
export async function signAgreement(id: string, signatureUrl: string) {
  return prisma.agreement.update({
    where: { id },
    data: { status: 1, signatureUrl },
  });
}
