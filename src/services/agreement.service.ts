import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import type {
  CreateAgreementInput,
  AgreementQueryInput,
} from "@/schemas/promotion";
import { upsertAgreementDoc, fireSearchSync } from "./search.service";
import type { AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";

// ========== 合同 ==========

/**
 * 行级数据守卫上下文。
 *
 * 字段说明：Order 行级销售归属字段名为 sellerId（Lead 是 salesUserId，两边语义同但字段名异）。
 */
export interface AgreementScope {
  campusIds: string[]; // 空数组 = 不按校区过滤（仅 super_admin 适用）
  sellerId: string | null; // 非 null = 仅本销售自己名下订单的合同（Order.sellerId）
  isSuperAdmin: boolean;
}

/** 从 AuthContext 派生 AgreementScope（route 层入口辅助）。 */
export function buildAgreementScope(ctx: AuthContext): AgreementScope {
  const dataScope = getDataScope(ctx);
  return {
    isSuperAdmin: ctx.isSuperAdmin,
    campusIds: ctx.isSuperAdmin ? [] : ctx.campusIds,
    sellerId: dataScope === "sales" ? ctx.userId : null,
  };
}

/** service 层数据越权异常（路由层捕获后返回 403） */
export class AgreementAccessDeniedError extends Error {
  readonly code = "AGREEMENT_ACCESS_DENIED" as const;
  constructor(message = "无权访问该合同所属订单") {
    super(message);
    this.name = "AgreementAccessDeniedError";
  }
}

/** 生成合同编号 */
function generateAgreementNo(): string {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `AG${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

/**
 * 校验订单是否在 scope 可见范围内（campus + sales 行级双重过滤）。
 * 返回订单用于后续生成合同；越权时 throw AgreementAccessDeniedError。
 */
async function assertOrderAccessible(orderId: string, scope: AgreementScope) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, campusId: true, sellerId: true },
  });
  if (!order) throw new AgreementAccessDeniedError("订单不存在");
  if (!scope.isSuperAdmin && scope.campusIds.length > 0 && !scope.campusIds.includes(order.campusId)) {
    throw new AgreementAccessDeniedError();
  }
  if (scope.sellerId !== null && order.sellerId !== scope.sellerId) {
    throw new AgreementAccessDeniedError("仅可对自己名下订单生成或签署合同");
  }
  return order;
}

/** 创建合同 */
export async function createAgreement(input: CreateAgreementInput, scope: AgreementScope) {
  await assertOrderAccessible(input.orderId, scope);
  const { formDataJson, ...rest } = input;
  const created = await prisma.agreement.create({
    data: {
      ...rest,
      agreementNo: generateAgreementNo(),
      status: 0,
      ...(formDataJson !== undefined ? { formDataJson: formDataJson as Prisma.InputJsonValue } : {}),
    },
  });
  fireSearchSync(`upsertAgreementDoc(create)`, upsertAgreementDoc(created.id));
  return created;
}

/** 查询合同 */
export async function queryAgreements(input: AgreementQueryInput, scope: AgreementScope) {
  const { orderId, status, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const orderWhere: Record<string, unknown> = {};
  if (!scope.isSuperAdmin && scope.campusIds.length > 0) {
    orderWhere.campusId = { in: scope.campusIds };
  }
  if (scope.sellerId !== null) {
    orderWhere.sellerId = scope.sellerId;
  }

  const where: Record<string, unknown> = {};
  if (orderId) where.orderId = orderId;
  if (status !== undefined) where.status = status;
  if (Object.keys(orderWhere).length > 0) {
    where.order = orderWhere;
  }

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

/** 签署合同（管理后台入口；公开签合同走 /api/sign/[id] 不受此守卫约束） */
export async function signAgreement(id: string, signatureUrl: string, scope: AgreementScope) {
  const agreement = await prisma.agreement.findUnique({
    where: { id },
    select: { id: true, orderId: true },
  });
  if (!agreement) throw new AgreementAccessDeniedError("合同不存在");
  await assertOrderAccessible(agreement.orderId, scope);
  const updated = await prisma.agreement.update({
    where: { id },
    data: { status: 1, signatureUrl },
  });
  fireSearchSync(`upsertAgreementDoc(sign)`, upsertAgreementDoc(id));
  return updated;
}
