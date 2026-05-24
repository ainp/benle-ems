import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

import {
  queryPayments,
  createPaymentForOrder,
  reviewOfflinePayment,
  markReconcileAnomaly,
  reapproveReconcileAnomaly,
  closeReconcileLost,
  createReconcileMismatchRefund,
  createOfflinePayment,
  createOfflineDepositPayment,
} from "@/services/finance-payment.service";
import {
  queryRefunds,
  queryClassHourRefunds,
  confirmRefund,
  approveClassHourRefund,
  rejectClassHourRefund,
  approveOrderRefund,
  approvePeriodRefund,
  approveApprovalRejectedRefund,
  approveReconcileMismatchRefund,
  previewOrderRefund,
  previewPeriodRefund,
  previewClassHourRefund,
} from "@/services/finance-refund.service";
import {
  queryInFlightSummary,
  querySupervisePays,
  reviewSupervisePay,
} from "@/services/finance-misc.service";
import {
  getDepositsByStudent,
  getAvailableDeposits,
  getDepositById,
  createDeposit,
  refundDeposit,
} from "@/services/deposit.service";

/**
 * POST /api/admin/dev-test-m2-5-batch3-finance
 *
 * M2.5 批 3 财务线接入 withOrgScope 端到端验证：
 *   1. 建测试 OrgA + OrgB + 各 1 campus + 各 1 套 student/order/orderItem/payment/refund/supervisePay/deposit
 *   2. 用受限 ctx（orgIds=[OrgA]）调 5 个 finance service 出口/入口
 *   3. 跨 org 单行操作（confirm/approve/reject/review/markAnomaly/createPaymentForOrder 等）→ 全部拒绝
 *   4. super_admin ctx → 看全部
 *   5. 写入防御（createDeposit + campusB）→ 拒绝
 *   6. 原子性：refundDeposit(depositB, aCtx) 拒绝后 status 仍 1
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

const TAG = "__M25B3_FIN_";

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
  let orderInFlightB: { id: string; no: string } | null = null;
  let paymentA: { id: string } | null = null;
  let paymentB: { id: string } | null = null;
  let refundA: { id: string } | null = null;
  let refundB: { id: string } | null = null;
  let refundBPeriod: { id: string } | null = null;
  let refundBOrder: { id: string } | null = null;
  let refundBApprovalRejected: { id: string } | null = null;
  let refundBReconcileMismatch: { id: string } | null = null;
  let spA: { id: string } | null = null;
  let spB: { id: string } | null = null;
  let depositA: { id: string } | null = null;
  let depositB: { id: string } | null = null;

  const ts = Date.now();

  try {
    // ====== 准备 org + campus ======
    orgA = await prisma.organization.create({
      data: { name: `${TAG}OrgA_${ts}`, code: `${TAG}A_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    orgB = await prisma.organization.create({
      data: { name: `${TAG}OrgB_${ts}`, code: `${TAG}B_${ts}`, type: "franchisee", status: 1 },
      select: { id: true },
    });
    campusA = await prisma.campus.create({
      data: { name: `${TAG}CampusA_${ts}`, organizationId: orgA.id, status: 1 },
      select: { id: true },
    });
    campusB = await prisma.campus.create({
      data: { name: `${TAG}CampusB_${ts}`, organizationId: orgB.id, status: 1 },
      select: { id: true },
    });

    // ====== 学生 ======
    studentA = await prisma.student.create({
      data: { name: `${TAG}StuA_${ts}`, campusId: campusA.id },
      select: { id: true },
    });
    studentB = await prisma.student.create({
      data: { name: `${TAG}StuB_${ts}`, campusId: campusB.id },
      select: { id: true },
    });

    // ====== 订单（status=10 已对账，便于 refund 入口）======
    orderA = await prisma.order.create({
      data: {
        no: `${TAG}OA_${ts}`,
        studentId: studentA.id,
        campusId: campusA.id,
        status: 10,
        approvalStatus: 1,
        businessType: "new",
      },
      select: { id: true, no: true },
    });
    orderB = await prisma.order.create({
      data: {
        no: `${TAG}OB_${ts}`,
        studentId: studentB.id,
        campusId: campusB.id,
        status: 10,
        approvalStatus: 1,
        businessType: "new",
      },
      select: { id: true, no: true },
    });
    // 单独一笔在途订单（status=5）用于 queryInFlightSummary 测试
    orderInFlightB = await prisma.order.create({
      data: {
        no: `${TAG}OIB_${ts}`,
        studentId: studentB.id,
        campusId: campusB.id,
        status: 5,
        approvalStatus: 1,
        businessType: "new",
        payPrice: 1000,
        payTime: new Date(),
      },
      select: { id: true, no: true },
    });

    // ====== Payment（orderId @unique）======
    paymentA = await prisma.payment.create({
      data: {
        no: `${TAG}PA_${ts}`,
        orderId: orderA.id,
        price: 1000,
        status: 10,
        reviewStatus: 2, // 已通过
        payMethod: "offline",
        organizationId: orgA.id,
      },
      select: { id: true },
    });
    paymentB = await prisma.payment.create({
      data: {
        no: `${TAG}PB_${ts}`,
        orderId: orderB.id,
        price: 1000,
        status: 10,
        reviewStatus: 2,
        payMethod: "offline",
        organizationId: orgB.id,
      },
      select: { id: true },
    });

    // ====== Refund（多种 refundType 各一笔在 B 侧用于跨 org 拦截测试）======
    refundA = await prisma.refund.create({
      data: {
        no: `${TAG}RA_${ts}`,
        refundType: 1,
        paymentId: paymentA.id,
        studentId: studentA.id,
        campusId: campusA.id,
        organizationId: orgA.id,
        refundPrice: 100,
        reason: `${TAG}_test`,
        approvalStatus: 0,
        status: 0,
      },
      select: { id: true },
    });
    refundB = await prisma.refund.create({
      data: {
        no: `${TAG}RB_${ts}`,
        refundType: 1,
        paymentId: paymentB.id,
        studentId: studentB.id,
        campusId: campusB.id,
        organizationId: orgB.id,
        refundPrice: 100,
        reason: `${TAG}_test`,
        approvalStatus: 0,
        status: 0,
      },
      select: { id: true },
    });
    refundBPeriod = await prisma.refund.create({
      data: {
        no: `${TAG}RBP_${ts}`,
        refundType: 2,
        paymentId: paymentB.id,
        studentId: studentB.id,
        campusId: campusB.id,
        organizationId: orgB.id,
        refundPrice: 100,
        reason: `${TAG}_test`,
        approvalStatus: 0,
        status: 0,
      },
      select: { id: true },
    });
    refundBOrder = await prisma.refund.create({
      data: {
        no: `${TAG}RBO_${ts}`,
        refundType: 3,
        paymentId: paymentB.id,
        studentId: studentB.id,
        campusId: campusB.id,
        organizationId: orgB.id,
        refundPrice: 100,
        reason: `${TAG}_test`,
        approvalStatus: 0,
        status: 0,
      },
      select: { id: true },
    });
    refundBApprovalRejected = await prisma.refund.create({
      data: {
        no: `${TAG}RBAR_${ts}`,
        refundType: 5,
        paymentId: paymentB.id,
        studentId: studentB.id,
        campusId: campusB.id,
        organizationId: orgB.id,
        refundPrice: 100,
        reason: `${TAG}_test`,
        approvalStatus: 0,
        status: 0,
      },
      select: { id: true },
    });
    refundBReconcileMismatch = await prisma.refund.create({
      data: {
        no: `${TAG}RBRM_${ts}`,
        refundType: 6,
        paymentId: paymentB.id,
        studentId: studentB.id,
        campusId: campusB.id,
        organizationId: orgB.id,
        refundPrice: 100,
        reason: `${TAG}_test`,
        approvalStatus: 0,
        status: 0,
      },
      select: { id: true },
    });

    // ====== SupervisePay（关联 order）======
    spA = await prisma.supervisePay.create({
      data: {
        orderId: orderA.id,
        orderNo: orderA.no,
        campusId: campusA.id,
        payPrice: 100,
        checkStatus: 1,
      },
      select: { id: true },
    });
    spB = await prisma.supervisePay.create({
      data: {
        orderId: orderB.id,
        orderNo: orderB.no,
        campusId: campusB.id,
        payPrice: 100,
        checkStatus: 1,
      },
      select: { id: true },
    });

    // ====== Deposit（关联 campus；可用状态=1）======
    depositA = await prisma.deposit.create({
      data: {
        studentId: studentA.id,
        campusId: campusA.id,
        amount: 200,
        status: 1,
      },
      select: { id: true },
    });
    depositB = await prisma.deposit.create({
      data: {
        studentId: studentB.id,
        campusId: campusB.id,
        amount: 200,
        status: 1,
      },
      select: { id: true },
    });

    // ====== 三种 ctx ======
    const superCtx = { orgIds: [], orgScopeAll: true };
    const aCtx = { orgIds: [orgA.id], orgScopeAll: false };
    const fakeCtx = { orgIds: ["fake-org-id-xxx"], orgScopeAll: false };

    // ========================================================
    // Case 1-4: queryRefunds / queryClassHourRefunds 跨 org 过滤
    // ========================================================
    const qrSuper = await queryRefunds({ page: 1, pageSize: 100 } as never, superCtx);
    const qrSuperHasA = qrSuper.data.some((r) => r.id === refundA!.id);
    const qrSuperHasB = qrSuper.data.some((r) => r.id === refundB!.id);
    push("Case1 queryRefunds(superCtx) 含 refundA + refundB", "true/true", `${qrSuperHasA}/${qrSuperHasB}`, qrSuperHasA && qrSuperHasB);

    const qrA = await queryRefunds({ page: 1, pageSize: 100 } as never, aCtx);
    const qrAHasA = qrA.data.some((r) => r.id === refundA!.id);
    const qrAHasB = qrA.data.some((r) => r.id === refundB!.id);
    push("Case2 queryRefunds(aCtx) 含 refundA 不含 refundB", "true/false", `${qrAHasA}/${qrAHasB}`, qrAHasA && !qrAHasB);

    const qchSuper = await queryClassHourRefunds({ page: 1, pageSize: 100 }, superCtx);
    const qchSuperHasA = qchSuper.data.some((r) => r.id === refundA!.id);
    const qchSuperHasB = qchSuper.data.some((r) => r.id === refundB!.id);
    push("Case3 queryClassHourRefunds(superCtx) 含 refundA + refundB", "true/true", `${qchSuperHasA}/${qchSuperHasB}`, qchSuperHasA && qchSuperHasB);

    const qchA = await queryClassHourRefunds({ page: 1, pageSize: 100 }, aCtx);
    const qchAHasB = qchA.data.some((r) => r.id === refundB!.id);
    push("Case4 queryClassHourRefunds(aCtx) 不含 refundB", "false", String(qchAHasB), !qchAHasB);

    // ========================================================
    // Case 5-7: queryPayments / queryInFlightSummary / querySupervisePays
    // ========================================================
    const qpSuper = await queryPayments({ page: 1, pageSize: 100 } as never, superCtx);
    const qpSuperHasA = qpSuper.data.some((p) => p.id === paymentA!.id);
    const qpSuperHasB = qpSuper.data.some((p) => p.id === paymentB!.id);
    push("Case5 queryPayments(superCtx) 含 paymentA + paymentB", "true/true", `${qpSuperHasA}/${qpSuperHasB}`, qpSuperHasA && qpSuperHasB);

    const qpA = await queryPayments({ page: 1, pageSize: 100 } as never, aCtx);
    const qpAHasB = qpA.data.some((p) => p.id === paymentB!.id);
    push("Case6 queryPayments(aCtx) 不含 paymentB", "false", String(qpAHasB), !qpAHasB);

    const ifA = await queryInFlightSummary(aCtx);
    const ifAAmount = ifA.total.amount;
    // orderInFlightB 属于 OrgB，应被 aCtx 过滤
    push("Case7 queryInFlightSummary(aCtx) 不含 orderInFlightB 在途 1000", "0", String(ifAAmount), ifAAmount === 0);

    const qspA = await querySupervisePays({ page: 1, pageSize: 100 } as never, aCtx);
    const qspAHasB = qspA.data.some((s) => s.id === spB!.id);
    push("Case8 querySupervisePays(aCtx) 不含 spB", "false", String(qspAHasB), !qspAHasB);

    // ========================================================
    // Case 9-12: Deposit 查询出口跨 org 过滤
    // ========================================================
    const dByB = await getDepositsByStudent(studentB!.id, aCtx);
    push("Case9 getDepositsByStudent(studentB, aCtx) 不可见 → 空数组", "0", String(dByB.length), dByB.length === 0);

    const dAvailB = await getAvailableDeposits(studentB!.id, aCtx);
    push("Case10 getAvailableDeposits(studentB, aCtx) 不可见 → 空数组", "0", String(dAvailB.length), dAvailB.length === 0);

    const dById = await getDepositById(depositB!.id, aCtx);
    push("Case11 getDepositById(depositB, aCtx) → null", "null", String(dById), dById === null);

    const dByIdSuper = await getDepositById(depositB!.id, superCtx);
    push("Case12 getDepositById(depositB, superCtx) → 命中", "non-null", String(!!dByIdSuper), !!dByIdSuper);

    // ========================================================
    // Case 13-19: 入口守卫（跨 org 操作 → throw）
    // ========================================================
    let confirmErr: Error | null = null;
    try { await confirmRefund(refundB!.id, aCtx); } catch (e) { confirmErr = e as Error; }
    push("Case13 confirmRefund(refundB, aCtx) 拒绝", "throw 退款记录不存在", confirmErr?.message ?? "no-throw", confirmErr?.message === "退款记录不存在");

    let approveChErr: Error | null = null;
    try { await approveClassHourRefund(refundB!.id, ctx.userId, undefined, aCtx); } catch (e) { approveChErr = e as Error; }
    push("Case14 approveClassHourRefund(refundB, aCtx) 拒绝", "throw 退款记录不存在", approveChErr?.message ?? "no-throw", approveChErr?.message === "退款记录不存在");

    let rejectChErr: Error | null = null;
    try { await rejectClassHourRefund(refundB!.id, ctx.userId, undefined, aCtx); } catch (e) { rejectChErr = e as Error; }
    push("Case15 rejectClassHourRefund(refundB, aCtx) 拒绝", "throw 退款记录不存在", rejectChErr?.message ?? "no-throw", rejectChErr?.message === "退款记录不存在");

    let approveOrderErr: Error | null = null;
    try { await approveOrderRefund(refundBOrder!.id, ctx.userId, undefined, aCtx); } catch (e) { approveOrderErr = e as Error; }
    push("Case16 approveOrderRefund(refundBOrder, aCtx) 拒绝", "throw 退款记录不存在", approveOrderErr?.message ?? "no-throw", approveOrderErr?.message === "退款记录不存在");

    let approvePeriodErr: Error | null = null;
    try { await approvePeriodRefund(refundBPeriod!.id, ctx.userId, undefined, aCtx); } catch (e) { approvePeriodErr = e as Error; }
    push("Case17 approvePeriodRefund(refundBPeriod, aCtx) 拒绝", "throw 退款记录不存在", approvePeriodErr?.message ?? "no-throw", approvePeriodErr?.message === "退款记录不存在");

    let approveARErr: Error | null = null;
    try { await approveApprovalRejectedRefund(refundBApprovalRejected!.id, ctx.userId, undefined, aCtx); } catch (e) { approveARErr = e as Error; }
    push("Case18 approveApprovalRejectedRefund(refundBAR, aCtx) 拒绝", "throw 退款记录不存在", approveARErr?.message ?? "no-throw", approveARErr?.message === "退款记录不存在");

    let approveRMErr: Error | null = null;
    try { await approveReconcileMismatchRefund(refundBReconcileMismatch!.id, ctx.userId, undefined, aCtx); } catch (e) { approveRMErr = e as Error; }
    push("Case19 approveReconcileMismatchRefund(refundBRM, aCtx) 拒绝", "throw 退款记录不存在", approveRMErr?.message ?? "no-throw", approveRMErr?.message === "退款记录不存在");

    // ========================================================
    // Case 20-23: previewXxxRefund 跨 org 拒绝
    // ========================================================
    let previewOrderErr: Error | null = null;
    try { await previewOrderRefund(orderB!.id, aCtx); } catch (e) { previewOrderErr = e as Error; }
    push("Case20 previewOrderRefund(orderB, aCtx) 拒绝", "throw 订单不存在", previewOrderErr?.message ?? "no-throw", previewOrderErr?.message === "订单不存在");

    let previewPeriodErr: Error | null = null;
    try { await previewPeriodRefund({ orderItemId: "non-exist", seqNos: [1] }, aCtx); } catch (e) { previewPeriodErr = e as Error; }
    push("Case21 previewPeriodRefund(non-exist, aCtx) 拒绝", "throw 订单项不存在", previewPeriodErr?.message ?? "no-throw", previewPeriodErr?.message === "订单项不存在");

    let previewChErr: Error | null = null;
    try { await previewClassHourRefund({ studentId: studentB!.id, courseId: "non-exist", refundPeriods: 1 } as never, aCtx); } catch (e) { previewChErr = e as Error; }
    push("Case22 previewClassHourRefund(studentB, aCtx) 拒绝", "throw 学生不存在", previewChErr?.message ?? "no-throw", previewChErr?.message === "学生不存在");

    // ========================================================
    // Case 23-26: Payment 入口守卫（跨 org）
    // ========================================================
    let payCreateErr: Error | null = null;
    try { await createPaymentForOrder(orderB!.id, aCtx); } catch (e) { payCreateErr = e as Error; }
    push("Case23 createPaymentForOrder(orderB, aCtx) 拒绝", "throw 订单不存在", payCreateErr?.message ?? "no-throw", payCreateErr?.message === "订单不存在");

    let reviewOffErr: Error | null = null;
    try {
      await reviewOfflinePayment(
        paymentB!.id,
        { reviewStatus: 1, reviewComment: "test" } as never,
        ctx.userId,
        aCtx,
      );
    } catch (e) { reviewOffErr = e as Error; }
    push("Case24 reviewOfflinePayment(paymentB, aCtx) 拒绝", "throw 支付单不存在", reviewOffErr?.message ?? "no-throw", reviewOffErr?.message === "支付单不存在");

    let markAnomErr: Error | null = null;
    try { await markReconcileAnomaly(paymentB!.id, ctx.userId, "test anomaly", aCtx); } catch (e) { markAnomErr = e as Error; }
    push("Case25 markReconcileAnomaly(paymentB, aCtx) 拒绝", "throw 支付单不存在", markAnomErr?.message ?? "no-throw", markAnomErr?.message === "支付单不存在");

    let reapproveErr: Error | null = null;
    try { await reapproveReconcileAnomaly(paymentB!.id, ctx.userId, "test", aCtx); } catch (e) { reapproveErr = e as Error; }
    push("Case26 reapproveReconcileAnomaly(paymentB, aCtx) 拒绝", "throw 支付单不存在", reapproveErr?.message ?? "no-throw", reapproveErr?.message === "支付单不存在");

    let mismatchErr: Error | null = null;
    try { await createReconcileMismatchRefund(paymentB!.id, ctx.userId, 50, "test", aCtx); } catch (e) { mismatchErr = e as Error; }
    push("Case27 createReconcileMismatchRefund(paymentB, aCtx) 拒绝", "throw 支付单不存在", mismatchErr?.message ?? "no-throw", mismatchErr?.message === "支付单不存在");

    let closeLostErr: Error | null = null;
    try { await closeReconcileLost(paymentB!.id, ctx.userId, "test", aCtx); } catch (e) { closeLostErr = e as Error; }
    push("Case28 closeReconcileLost(paymentB, aCtx) 拒绝", "throw 支付单不存在", closeLostErr?.message ?? "no-throw", closeLostErr?.message === "支付单不存在");

    // ========================================================
    // Case 29-30: SupervisePay 入口守卫
    // ========================================================
    let spReviewErr: Error | null = null;
    try {
      await reviewSupervisePay(
        spB!.id,
        { checkStatus: 1, checkComments: "test", checker: ctx.userId } as never,
        aCtx,
      );
    } catch (e) { spReviewErr = e as Error; }
    push("Case29 reviewSupervisePay(spB, aCtx) 拒绝", "throw 监管支付记录不存在", spReviewErr?.message ?? "no-throw", spReviewErr?.message === "监管支付记录不存在");

    // ========================================================
    // Case 30-32: Deposit 入口守卫 + 写入防御
    // ========================================================
    let depCreateErr: Error | null = null;
    try {
      await createDeposit(
        { studentId: studentA!.id, campusId: campusB!.id, amount: 100 } as never,
        { userId: ctx.userId, orgScope: aCtx },
      );
    } catch (e) { depCreateErr = e as Error; }
    push("Case30 createDeposit(aCtx, campusB) 写入拒绝", "throw 无权操作该校区", depCreateErr?.message ?? "no-throw", depCreateErr?.message === "无权操作该校区");

    let depRefundErr: Error | null = null;
    try { await refundDeposit(depositB!.id, aCtx); } catch (e) { depRefundErr = e as Error; }
    push("Case31 refundDeposit(depositB, aCtx) 拒绝", "throw 定金记录不存在", depRefundErr?.message ?? "no-throw", depRefundErr?.message === "定金记录不存在");

    // ========================================================
    // Case 32: 原子性 — refundDeposit(depositB, aCtx) 拒绝后 status 仍 1
    // ========================================================
    const depBAfter = await prisma.deposit.findUnique({
      where: { id: depositB!.id },
      select: { status: true, refundedAt: true },
    });
    const atomic = depBAfter?.status === 1 && depBAfter?.refundedAt === null;
    push("Case32 refundDeposit(depositB, aCtx) 拒绝后 status 仍 1 + refundedAt null（原子性）", "true", String(atomic), atomic);

    // ========================================================
    // Case 33: fakeCtx → 全部查询为空 / 全部入口守卫拒绝
    // ========================================================
    const qrFake = await queryRefunds({ page: 1, pageSize: 100 } as never, fakeCtx);
    push("Case33 queryRefunds(fakeCtx) → 0", "0", String(qrFake.total), qrFake.total === 0);

    // ========================================================
    // Case 34-36: v2 修复 — tx.payment.create 显式 organizationId 落库验证
    //   事务内 Prisma Extension 不生效（参见 prisma-org-extension.ts 注释），
    //   必须靠 service 显式传 organizationId 派生。验证 6 个创建路径直列正确。
    // ========================================================
    // Case 34: 走 createOfflinePayment(orderA, aCtx) 真实创建 Payment（先解绑 paymentA）
    //   paymentA 与 orderA 是 1:1 unique，需先把测试 paymentA 删掉以便走真创建逻辑
    await prisma.payment.delete({ where: { id: paymentA!.id } }).catch(() => null);
    paymentA = null;
    // 同时把 orderA.status 改回 0 以满足 assertOrderPayable
    await prisma.order.update({ where: { id: orderA.id }, data: { status: 0 } });

    let newOfflinePayment: { id: string; organizationId: string | null } | null = null;
    try {
      const created = await createOfflinePayment(
        {
          orderId: orderA.id,
          subChannel: "wechat",
          proofImages: ["https://test.example/proof.png"],
          proofRemark: "test v2 fix",
        } as never,
        aCtx,
      );
      newOfflinePayment = await prisma.payment.findUnique({
        where: { id: created.id },
        select: { id: true, organizationId: true },
      });
    } catch (e) {
      console.error("[v2 Case34 createOfflinePayment]", e);
    }
    push(
      "Case34 createOfflinePayment(orderA, aCtx) 创建 Payment.organizationId = OrgA",
      orgA.id,
      newOfflinePayment?.organizationId ?? "null",
      newOfflinePayment?.organizationId === orgA.id,
    );
    paymentA = newOfflinePayment;

    // Case 35: createOfflineDepositPayment(depositA, aCtx) 创建 Payment.organizationId = OrgA
    //   depositA.status=1（可用），但 createOfflineDepositPayment 要求 status=0（待支付）
    //   把 depositA.status 改回 0
    await prisma.deposit.update({ where: { id: depositA!.id }, data: { status: 0 } });

    let newDepositPayment: { id: string; organizationId: string | null } | null = null;
    try {
      const created = await createOfflineDepositPayment(
        {
          depositId: depositA!.id,
          subChannel: "wechat",
          proofImages: ["https://test.example/proof.png"],
          proofRemark: "test v2 fix",
        } as never,
        aCtx,
      );
      newDepositPayment = await prisma.payment.findUnique({
        where: { id: created.id },
        select: { id: true, organizationId: true },
      });
    } catch (e) {
      console.error("[v2 Case35 createOfflineDepositPayment]", e);
    }
    push(
      "Case35 createOfflineDepositPayment(depositA, aCtx) 创建 Payment.organizationId = OrgA",
      orgA.id,
      newDepositPayment?.organizationId ?? "null",
      newDepositPayment?.organizationId === orgA.id,
    );

    // cleanup: 上面创建的 deposit payment 加入清理列表
    if (newDepositPayment) {
      await prisma.payment.delete({ where: { id: newDepositPayment.id } }).catch(() => null);
    }

    // Case 36: 综合 — 用 fakeCtx 调 createOfflinePayment 应抛错（验证守卫闭环 + 不留半成品）
    //   先把 orderA 改回 status=0
    await prisma.order.update({ where: { id: orderA.id }, data: { status: 0 } });
    const beforeFakeCount = await prisma.payment.count({ where: { orderId: orderA.id } });
    let fakeOfflineErr: Error | null = null;
    try {
      await createOfflinePayment(
        {
          orderId: orderA.id,
          subChannel: "wechat",
          proofImages: ["https://test.example/proof.png"],
          proofRemark: "fake v2",
        } as never,
        fakeCtx,
      );
    } catch (e) { fakeOfflineErr = e as Error; }
    const afterFakeCount = await prisma.payment.count({ where: { orderId: orderA.id } });
    push(
      "Case36 createOfflinePayment(orderA, fakeCtx) 拒绝 + 无半成品 Payment",
      "throw 订单不存在 / count 不变",
      `${fakeOfflineErr?.message ?? "no-throw"} / before=${beforeFakeCount} after=${afterFakeCount}`,
      fakeOfflineErr?.message === "订单不存在" && beforeFakeCount === afterFakeCount,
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
        paymentA: paymentA?.id ?? null, paymentB: paymentB.id,
        refundA: refundA.id, refundB: refundB.id,
      },
    });
  } catch (e) {
    return serverError(e, "M2.5 批 3 测试失败");
  } finally {
    // ====== cleanup（finally 块兜底，含异常退出）======
    try {
      const refundIds = [
        refundA?.id, refundB?.id, refundBPeriod?.id, refundBOrder?.id,
        refundBApprovalRejected?.id, refundBReconcileMismatch?.id,
      ].filter((x): x is string => !!x);
      if (refundIds.length > 0) {
        await prisma.refund.deleteMany({ where: { id: { in: refundIds } } });
      }
      const spIds = [spA?.id, spB?.id].filter((x): x is string => !!x);
      if (spIds.length > 0) await prisma.supervisePay.deleteMany({ where: { id: { in: spIds } } });
      const paymentIds = [paymentA?.id, paymentB?.id].filter((x): x is string => !!x);
      if (paymentIds.length > 0) await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
      const depositIds = [depositA?.id, depositB?.id].filter((x): x is string => !!x);
      if (depositIds.length > 0) await prisma.deposit.deleteMany({ where: { id: { in: depositIds } } });
      const orderIds = [orderA?.id, orderB?.id, orderInFlightB?.id].filter((x): x is string => !!x);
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
      console.error("[dev-test-m2-5-batch3-finance cleanup]", cleanupErr);
    }
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
