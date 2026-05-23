import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

import {
  queryOrders,
  getOrderById,
  updateOrder,
  cancelOrder,
  undoCancelOrder,
  deleteOrder,
} from "@/services/order-query.service";
import { resubmitOrder } from "@/services/order-crud.service";
import { calculatePrice } from "@/services/order-price.service";
import {
  approveOrder,
  rejectOrder,
  queryPendingApprovals,
} from "@/services/order-approval.service";
import {
  createAgreement,
  queryAgreements,
  signAgreement,
  AgreementAccessDeniedError,
  type AgreementScope,
} from "@/services/agreement.service";
import { createOrder } from "@/services/order-crud.service";

/**
 * POST /api/admin/dev-test-m2-5-batch2-orders
 *
 * M2.5 批 2 订单线接入 withOrgScope 端到端验证：
 *   1. 建测试 OrgA + OrgB + 各 1 个 campus + 各 1 套 student/order/orderApproval/agreement
 *   2. 用受限 ctx（orgIds=[OrgA]）调 13 个 service → 只看到 OrgA 数据
 *   3. 跨 org 单行操作（getOrderById/update/cancel/delete/undoCancel/resubmit/approve/reject）→ 全部拒绝
 *   4. super_admin ctx → 看全部
 *   5. 伪造 ctx → 全部拒绝
 *   6. 写入防御（createOrder/calculatePrice + input.campusId 跨 org）→ 拒绝
 *   7. cleanup（finally 块兜底）
 *
 * 仅 dev + super_admin 可调
 */

interface CaseResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

const TAG = "__M25B2_TEST_";

async function handlePost(_req: NextRequest, ctx: AuthContext) {
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (dbUrl.includes("ems_prod")) {
    return forbidden("dev-only 测试端点（检测到 prod DATABASE_URL）");
  }
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅 super_admin 可调用");
  }

  const cases: CaseResult[] = [];
  const push = (name: string, expected: unknown, actual: unknown, ok: boolean) => {
    cases.push({ name, expected: String(expected), actual: String(actual), ok });
  };

  let orgA: { id: string } | null = null;
  let orgB: { id: string } | null = null;
  let campusA: { id: string } | null = null;
  let campusB: { id: string } | null = null;
  let studentA: { id: string } | null = null;
  let studentB: { id: string } | null = null;
  let orderA: { id: string; no: string } | null = null;
  let orderB: { id: string; no: string } | null = null;
  let orderBCancel: { id: string; no: string } | null = null; // 用于 undoCancelOrder 测试（先取消）
  let orderBResubmit: { id: string; no: string } | null = null; // 用于 resubmit 测试（status=0, approvalStatus=3）
  let approvalA: { id: string } | null = null;
  let approvalB: { id: string } | null = null;
  let agreementA: { id: string } | null = null;
  let agreementB: { id: string } | null = null;

  const ts = Date.now();

  try {
    // ====== 准备测试 org + campus + business data ======
    orgA = await prisma.organization.create({
      data: { name: `${TAG}OrgA_${ts}`, code: `${TAG}A_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    orgB = await prisma.organization.create({
      data: { name: `${TAG}OrgB_${ts}`, code: `${TAG}B_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });

    // Campus 显式带 organizationId（绕过 Extension HQ 默认）
    campusA = await prisma.campus.create({
      data: { name: `${TAG}CampusA_${ts}`, organizationId: orgA.id, status: 1 },
      select: { id: true },
    });
    campusB = await prisma.campus.create({
      data: { name: `${TAG}CampusB_${ts}`, organizationId: orgB.id, status: 1 },
      select: { id: true },
    });

    studentA = await prisma.student.create({
      data: { name: `${TAG}StuA_${ts}`, campusId: campusA.id },
      select: { id: true },
    });
    studentB = await prisma.student.create({
      data: { name: `${TAG}StuB_${ts}`, campusId: campusB.id },
      select: { id: true },
    });

    // 4 个订单（A1 / B1 / B-cancel / B-resubmit）
    orderA = await prisma.order.create({
      data: {
        no: `${TAG}OA_${ts}`,
        studentId: studentA.id,
        campusId: campusA.id,
        status: 0,
        approvalStatus: 0,
        businessType: "new",
      },
      select: { id: true, no: true },
    });
    orderB = await prisma.order.create({
      data: {
        no: `${TAG}OB_${ts}`,
        studentId: studentB.id,
        campusId: campusB.id,
        status: 0,
        approvalStatus: 0,
        businessType: "new",
      },
      select: { id: true, no: true },
    });
    orderBCancel = await prisma.order.create({
      data: {
        no: `${TAG}OBC_${ts}`,
        studentId: studentB.id,
        campusId: campusB.id,
        status: 30, // 已取消
        approvalStatus: 0,
        cancelledAt: new Date(),
        cancelReasonCode: "customer_request",
        cancelReason: `${TAG}_pre_cancel`,
        businessType: "new",
      },
      select: { id: true, no: true },
    });
    orderBResubmit = await prisma.order.create({
      data: {
        no: `${TAG}OBR_${ts}`,
        studentId: studentB.id,
        campusId: campusB.id,
        status: 0,
        approvalStatus: 3, // 审批拒绝
        businessType: "new",
      },
      select: { id: true, no: true },
    });

    // OrderApproval（用于 queryPendingApprovals 测试）
    approvalA = await prisma.orderApproval.create({
      data: { orderId: orderA.id, status: 1, approverUserId: ctx.userId },
      select: { id: true },
    });
    approvalB = await prisma.orderApproval.create({
      data: { orderId: orderB.id, status: 1, approverUserId: ctx.userId },
      select: { id: true },
    });

    // Agreement（用于 queryAgreements/signAgreement 测试）
    agreementA = await prisma.agreement.create({
      data: { orderId: orderA.id, agreementNo: `${TAG}AGA_${ts}`, status: 0 },
      select: { id: true },
    });
    agreementB = await prisma.agreement.create({
      data: { orderId: orderB.id, agreementNo: `${TAG}AGB_${ts}`, status: 0 },
      select: { id: true },
    });

    // ====== 前置健康检查：Extension 派生正确 ======
    const oA = await prisma.order.findUnique({ where: { id: orderA.id }, select: { organizationId: true } });
    const oB = await prisma.order.findUnique({ where: { id: orderB.id }, select: { organizationId: true } });
    push("前置：orderA.organizationId === OrgA", orgA.id, oA?.organizationId, oA?.organizationId === orgA.id);
    push("前置：orderB.organizationId === OrgB", orgB.id, oB?.organizationId, oB?.organizationId === orgB.id);

    // Agreement.organizationId 也应派生（通过 order.organizationId）
    const agA = await prisma.agreement.findUnique({ where: { id: agreementA.id }, select: { organizationId: true } });
    push("前置：agreementA.organizationId === OrgA", orgA.id, agA?.organizationId, agA?.organizationId === orgA.id);

    // ====== 三种 ctx ======
    const superCtx = { orgIds: [], orgScopeAll: true };
    const aCtx = { orgIds: [orgA.id], orgScopeAll: false };
    const fakeCtx = { orgIds: ["fake-org-id-xxx"], orgScopeAll: false };

    const orderAId = orderA.id;
    const orderBId = orderB.id;
    const orderBCancelId = orderBCancel.id;
    const orderBResubmitId = orderBResubmit.id;

    // ====== Case 1-3: queryOrders ======
    const baseQuery = { page: 1, pageSize: 100 } as const;
    const qSuperA = await queryOrders({ ...baseQuery, campusId: campusA.id }, superCtx);
    const qSuperAHit = qSuperA.data.find((o) => o.id === orderAId);
    push("Case1 queryOrders(superCtx, campusA) 含 orderA", "true", String(!!qSuperAHit), !!qSuperAHit);

    const qSuperB = await queryOrders({ ...baseQuery, campusId: campusB.id }, superCtx);
    const qSuperBHit = qSuperB.data.find((o) => o.id === orderBId);
    push("Case2 queryOrders(superCtx, campusB) 含 orderB", "true", String(!!qSuperBHit), !!qSuperBHit);

    const qACtxB = await queryOrders({ ...baseQuery, campusId: campusB.id }, aCtx);
    push("Case3 queryOrders(aCtx, campusB) 不含 orderB（跨 org 拦截） → total=0", "0", String(qACtxB.total), qACtxB.total === 0);

    // ====== Case 4-6: getOrderById ======
    const gSuper = await getOrderById(orderAId, superCtx);
    push("Case4 getOrderById(orderA, superCtx) 命中", "true", String(!!gSuper), !!gSuper);

    const gACtxB = await getOrderById(orderBId, aCtx);
    push("Case5 getOrderById(orderB, aCtx) 拦截 → null", "null", String(gACtxB), gACtxB === null);

    const gFake = await getOrderById(orderAId, fakeCtx);
    push("Case6 getOrderById(orderA, fakeCtx) 拦截 → null", "null", String(gFake), gFake === null);

    // ====== Case 7: updateOrder 跨 org 拒绝 ======
    let updErr: Error | null = null;
    try {
      await updateOrder(orderBId, { remark: `${TAG}_attempt` }, aCtx);
    } catch (e) {
      updErr = e as Error;
    }
    push("Case7 updateOrder(orderB, aCtx) 拒绝", "throw 订单不存在", updErr?.message ?? "no-throw", updErr?.message === "订单不存在");

    // ====== Case 8: cancelOrder 跨 org 拒绝 ======
    let cancelErr: Error | null = null;
    try {
      await cancelOrder(
        orderBId,
        { reasonCode: "customer_request", reason: "test reason", confirmText: "CANCEL" } as never,
        { operatorId: ctx.userId, orgScope: aCtx },
      );
    } catch (e) {
      cancelErr = e as Error;
    }
    push("Case8 cancelOrder(orderB, aCtx) 拒绝", "throw 订单不存在", cancelErr?.message ?? "no-throw", cancelErr?.message === "订单不存在");

    // ====== Case 9: undoCancelOrder 跨 org 拒绝（orderBCancel 已取消） ======
    let undoErr: Error | null = null;
    try {
      await undoCancelOrder(orderBCancelId, { operatorId: ctx.userId, orgScope: aCtx });
    } catch (e) {
      undoErr = e as Error;
    }
    push("Case9 undoCancelOrder(orderBCancel, aCtx) 拒绝", "throw 订单不存在", undoErr?.message ?? "no-throw", undoErr?.message === "订单不存在");

    // ====== Case 10: deleteOrder 跨 org 拒绝 ======
    let delErr: Error | null = null;
    try {
      await deleteOrder(orderBId, aCtx);
    } catch (e) {
      delErr = e as Error;
    }
    push("Case10 deleteOrder(orderB, aCtx) 拒绝", "throw 订单不存在", delErr?.message ?? "no-throw", delErr?.message === "订单不存在");

    // ====== Case 11: resubmitOrder 跨 org 拒绝 ======
    let resubErr: Error | null = null;
    try {
      await resubmitOrder(orderBResubmitId, { discountPolicyIds: [], discountPolicyAmounts: {} }, aCtx);
    } catch (e) {
      resubErr = e as Error;
    }
    push("Case11 resubmitOrder(orderBResubmit, aCtx) 拒绝", "throw 订单不存在", resubErr?.message ?? "no-throw", resubErr?.message === "订单不存在");

    // ====== Case 12: createOrder 跨 org 拒绝（写入防御 assertCampusOrgAccess）======
    let createErr: Error | null = null;
    try {
      await createOrder(
        {
          studentId: studentA.id,
          campusId: campusB.id,
          items: [],
          goodsItems: [],
          discountPolicyIds: [],
          discountPolicyAmounts: {},
          adjustPrice: 0,
          depositIds: [],
          transferIds: [],
        } as never,
        { userId: ctx.userId, orgScope: aCtx },
      );
    } catch (e) {
      createErr = e as Error;
    }
    push("Case12 createOrder(aCtx, campusB) 写入拒绝", "throw 无权操作该校区", createErr?.message ?? "no-throw", createErr?.message === "无权操作该校区");

    // ====== Case 13: calculatePrice 跨 org 拒绝（写入防御）======
    let priceErr: Error | null = null;
    try {
      await calculatePrice(
        {
          items: [],
          goodsItems: [{ goodsId: "fake-goods-id", quantity: 1 }],
          studentId: studentA.id,
          campusId: campusB.id,
          discountPolicyIds: [],
          discountPolicyAmounts: {},
          adjustPrice: 0,
          depositIds: [],
        } as never,
        aCtx,
      );
    } catch (e) {
      priceErr = e as Error;
    }
    push("Case13 calculatePrice(aCtx, campusB) 试算拒绝", "throw 无权操作该校区", priceErr?.message ?? "no-throw", priceErr?.message === "无权操作该校区");

    // ====== Case 14-15: approveOrder / rejectOrder 跨 org 拒绝 ======
    let approveErr: Error | null = null;
    try {
      await approveOrder(orderBId, ctx.userId, "test comment", aCtx);
    } catch (e) {
      approveErr = e as Error;
    }
    push("Case14 approveOrder(orderB, aCtx) 拒绝", "throw 订单不存在", approveErr?.message ?? "no-throw", approveErr?.message === "订单不存在");

    let rejectErr: Error | null = null;
    try {
      await rejectOrder(orderBId, ctx.userId, "test reject", aCtx);
    } catch (e) {
      rejectErr = e as Error;
    }
    push("Case15 rejectOrder(orderB, aCtx) 拒绝", "throw 订单不存在", rejectErr?.message ?? "no-throw", rejectErr?.message === "订单不存在");

    // ====== Case 16: queryPendingApprovals 跨 org 过滤 ======
    // aCtx 查 ctx.userId 待审批：应只看 OrgA 的 approval（含 approvalA，不含 approvalB）
    const papsA = await queryPendingApprovals(ctx.userId, aCtx);
    const papsAHasA = papsA.some((p) => p.orderId === orderAId);
    const papsAHasB = papsA.some((p) => p.orderId === orderBId);
    push(
      "Case16 queryPendingApprovals(aCtx) 含 orderA approval 不含 orderB approval",
      "hasA=true hasB=false",
      `hasA=${papsAHasA} hasB=${papsAHasB}`,
      papsAHasA && !papsAHasB,
    );

    // ====== Case 17-20: Agreement 跨 org 过滤 ======
    const scopeA: AgreementScope = {
      campusIds: [],
      sellerId: null,
      isSuperAdmin: false,
      orgScope: aCtx,
    };
    const scopeSuper: AgreementScope = {
      campusIds: [],
      sellerId: null,
      isSuperAdmin: true,
      orgScope: superCtx,
    };

    // Case17 createAgreement(aCtx, orderB) 拒绝 — 通过 assertOrderAccessible 第一层 orgScope 拦截
    let agCreateErr: Error | null = null;
    try {
      await createAgreement({ orderId: orderBId }, scopeA);
    } catch (e) {
      agCreateErr = e as Error;
    }
    push(
      "Case17 createAgreement(aCtx, orderB) 拒绝",
      "throw AgreementAccessDeniedError",
      agCreateErr?.message ?? "no-throw",
      agCreateErr instanceof AgreementAccessDeniedError,
    );

    // Case18 queryAgreements(aCtx) 不含 agreementB
    const agQa = await queryAgreements({ page: 1, pageSize: 100 } as never, scopeA);
    const agQaHasA = agQa.data.some((a) => a.id === agreementA?.id);
    const agQaHasB = agQa.data.some((a) => a.id === agreementB?.id);
    push(
      "Case18 queryAgreements(aCtx) 含 agreementA 不含 agreementB",
      "hasA=true hasB=false",
      `hasA=${agQaHasA} hasB=${agQaHasB}`,
      agQaHasA && !agQaHasB,
    );

    // Case19 signAgreement(aCtx, agreementB) 拒绝
    let signErr: Error | null = null;
    try {
      await signAgreement(agreementB.id, "data:image/png;base64,xxx", scopeA);
    } catch (e) {
      signErr = e as Error;
    }
    push(
      "Case19 signAgreement(aCtx, agreementB) 拒绝",
      "throw AgreementAccessDeniedError",
      signErr?.message ?? "no-throw",
      signErr instanceof AgreementAccessDeniedError,
    );

    // Case20 super 视角 queryAgreements 含 A + B
    const agQSuper = await queryAgreements({ page: 1, pageSize: 100 } as never, scopeSuper);
    const agQSupHasA = agQSuper.data.some((a) => a.id === agreementA?.id);
    const agQSupHasB = agQSuper.data.some((a) => a.id === agreementB?.id);
    push(
      "Case20 queryAgreements(super) 含 agreementA + agreementB",
      "hasA=true hasB=true",
      `hasA=${agQSupHasA} hasB=${agQSupHasB}`,
      agQSupHasA && agQSupHasB,
    );

    // ====== Case 21-23: 原子性 — 跨 org 拒绝后 DB 实际未变 ======
    const orderBBefore = await prisma.order.findUnique({
      where: { id: orderBId },
      select: { remark: true, deletedAt: true, status: true },
    });
    try { await updateOrder(orderBId, { remark: `${TAG}_should_not_apply` }, aCtx); } catch { /* expected */ }
    const orderBAfter = await prisma.order.findUnique({
      where: { id: orderBId },
      select: { remark: true, deletedAt: true, status: true },
    });
    const noUpdate = orderBBefore?.remark === orderBAfter?.remark
      && orderBBefore?.status === orderBAfter?.status
      && orderBBefore?.deletedAt === orderBAfter?.deletedAt;
    push("Case21 updateOrder(orderB, aCtx) 拒绝后 DB 实际未变（原子性）", "true", String(noUpdate), noUpdate);

    try { await deleteOrder(orderBId, aCtx); } catch { /* expected */ }
    const orderBAfterDel = await prisma.order.findUnique({
      where: { id: orderBId },
      select: { deletedAt: true },
    });
    push("Case22 deleteOrder(orderB, aCtx) 拒绝后 deletedAt 仍为 null", "null", String(orderBAfterDel?.deletedAt), orderBAfterDel?.deletedAt === null);

    try {
      await cancelOrder(
        orderBId,
        { reasonCode: "customer_request", reason: "test", confirmText: "CANCEL" } as never,
        { operatorId: ctx.userId, orgScope: aCtx },
      );
    } catch { /* expected */ }
    const orderBAfterCancel = await prisma.order.findUnique({
      where: { id: orderBId },
      select: { status: true, cancelledAt: true },
    });
    push("Case23 cancelOrder(orderB, aCtx) 拒绝后 status 仍为 0 + cancelledAt null", "status=0,cancelledAt=null", `status=${orderBAfterCancel?.status},cancelledAt=${orderBAfterCancel?.cancelledAt}`, orderBAfterCancel?.status === 0 && orderBAfterCancel?.cancelledAt === null);

    // ====== Case 24: super_admin 删除 orderA 软删除真正生效 ======
    try { await deleteOrder(orderAId, superCtx); } catch { /* should not throw */ }
    const orderAAfter = await prisma.order.findUnique({
      where: { id: orderAId },
      select: { deletedAt: true },
    });
    push("Case24 deleteOrder(orderA, superCtx) 真删（deletedAt 非 null）", "non-null", String(!!orderAAfter?.deletedAt), !!orderAAfter?.deletedAt);

    // ====== v5: queryPendingApprovals 不隐式过滤 deletedAt（业务回归守卫）======
    // orderA 上一步刚被 super_admin 软删除（deletedAt 非 null），其 approvalA 仍是 status=1 + approverUserId=ctx.userId 的孤儿
    // 期望：super_admin (orgScopeAll=true) 视角 queryPendingApprovals 仍能看到 approvalA（与 batch 2 前业务行为一致）
    const papsSuperAfterDel = await queryPendingApprovals(ctx.userId, superCtx);
    const papsSuperHasA = papsSuperAfterDel.some((p) => p.orderId === orderAId);
    push(
      "Case25 queryPendingApprovals(super) 仍含 orderA approval（即使 orderA 已软删除 — deletedAt 隐式过滤回归守卫）",
      "hasA=true",
      `hasA=${papsSuperHasA}`,
      papsSuperHasA,
    );

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({
      cases,
      total,
      passed,
      allOk: passed === total,
      testData: {
        orgA: orgA.id, orgB: orgB.id,
        campusA: campusA.id, campusB: campusB.id,
        orderA: orderA.id, orderB: orderB.id,
      },
    });
  } catch (e) {
    return serverError(e, "M2.5 批 2 测试失败");
  } finally {
    // ====== cleanup（finally 块兜底，含异常退出）======
    try {
      if (agreementA) await prisma.agreement.delete({ where: { id: agreementA.id } }).catch(() => null);
      if (agreementB) await prisma.agreement.delete({ where: { id: agreementB.id } }).catch(() => null);
      if (approvalA) await prisma.orderApproval.delete({ where: { id: approvalA.id } }).catch(() => null);
      if (approvalB) await prisma.orderApproval.delete({ where: { id: approvalB.id } }).catch(() => null);
      // Order: 用 deleteMany 兜底（先取消的/软删除的都要清）
      const orderIds = [orderA?.id, orderB?.id, orderBCancel?.id, orderBResubmit?.id].filter((x): x is string => !!x);
      if (orderIds.length > 0) {
        await prisma.orderStatusLog.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      if (studentA) {
        await prisma.studentDetail.deleteMany({ where: { studentId: studentA.id } });
        await prisma.student.delete({ where: { id: studentA.id } }).catch(() => null);
      }
      if (studentB) {
        await prisma.studentDetail.deleteMany({ where: { studentId: studentB.id } });
        await prisma.student.delete({ where: { id: studentB.id } }).catch(() => null);
      }
      if (campusA) await prisma.campus.delete({ where: { id: campusA.id } }).catch(() => null);
      if (campusB) await prisma.campus.delete({ where: { id: campusB.id } }).catch(() => null);
      if (orgA) await prisma.organization.delete({ where: { id: orgA.id } }).catch(() => null);
      if (orgB) await prisma.organization.delete({ where: { id: orgB.id } }).catch(() => null);
    } catch (cleanupErr) {
      console.error("[dev-test-m2-5-batch2-orders cleanup]", cleanupErr);
    }
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
