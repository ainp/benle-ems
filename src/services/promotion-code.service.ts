import { prisma } from "@/lib/prisma";
import crypto from "crypto";
import type {
  BatchCreateCodeInput,
  CodeQueryInput,
} from "@/schemas/promotion";

// ========== 优惠码 ==========

/** 批量生成优惠码 */
export async function batchCreateCodes(input: BatchCreateCodeInput) {
  const batchId = `B${Date.now().toString(36).toUpperCase()}`;
  const codes: string[] = [];

  // 生成唯一的8位十六进制码
  for (let i = 0; i < input.count; i++) {
    let code: string;
    let attempts = 0;
    do {
      code = crypto.randomBytes(4).toString("hex").toUpperCase();
      attempts++;
      if (attempts > 10) throw new Error("优惠码生成失败，请重试");
    } while (codes.includes(code));
    codes.push(code);
  }

  // 检查数据库中是否已存在
  const existing = await prisma.promotionCode.findMany({
    where: { code: { in: codes } },
    select: { code: true },
  });
  const existingSet = new Set(existing.map((e) => e.code));
  const uniqueCodes = codes.filter((c) => !existingSet.has(c));

  if (uniqueCodes.length < input.count) {
    throw new Error(`部分优惠码重复，成功生成 ${uniqueCodes.length}/${input.count}`);
  }

  await prisma.promotionCode.createMany({
    data: uniqueCodes.map((code) => ({
      code,
      batchId,
      managerId: input.managerId,
      campusId: input.campusId,
      concessionType: input.concessionType,
      fullAmount: input.fullAmount,
      deductAmount: input.deductAmount,
      discount: input.discount,
      endDate: input.endDate ? new Date(input.endDate) : undefined,
      remark: input.remark,
    })),
  });

  return { batchId, count: uniqueCodes.length, codes: uniqueCodes };
}

/** 查询优惠码 */
export async function queryCodes(input: CodeQueryInput) {
  const { batchId, status, campusId, managerId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (batchId) where.batchId = batchId;
  if (status !== undefined) where.status = status;
  if (campusId) where.campusId = campusId;
  if (managerId) where.managerId = managerId;

  const [data, total] = await Promise.all([
    prisma.promotionCode.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        manager: { select: { id: true, nickname: true } },
        campus: { select: { id: true, name: true } },
      },
    }),
    prisma.promotionCode.count({ where }),
  ]);

  return { data, total, page, pageSize };
}
