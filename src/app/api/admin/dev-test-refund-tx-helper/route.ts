import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";
import { resolveRefundOrgIdInTx } from "@/lib/prisma-org-extension";

/**
 * POST /api/admin/dev-test-refund-tx-helper
 *
 * Codex H1 fix 配套验证：resolveRefundOrgIdInTx 三层兜底正确性
 *   1. campusId 命中 → campus.organizationId
 *   2. paymentId 命中 → payment.organizationId
 *   3. orderId 命中 → order.organizationId
 *   4. 全空 → HQ 兜底
 *   5. campus 已存在但 organizationId=NULL（数据不一致兜底场景）→ 后续 ref 命中或 HQ
 *
 * 仅 dev + super_admin 可调；prod 直接 403
 */
interface CaseResult {
  name: string;
  expected: string;
  actual?: string;
  ok: boolean;
  error?: string;
}

async function handlePost(_req: NextRequest, ctx: AuthContext) {
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (dbUrl.includes("ems_prod")) {
    return forbidden("dev-only 测试端点（检测到 prod DATABASE_URL）");
  }
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅 super_admin 可调用");
  }

  const cases: CaseResult[] = [];
  const cleanup: Array<() => Promise<unknown>> = [];

  try {
    const hq = await prisma.organization.findUnique({ where: { code: "HQ" } });
    if (!hq) return error("NO_HQ", "HQ Organization 不存在");

    const ts = Date.now();

    // 临时 campus（绑 HQ —— 单租户期默认）
    const campus = await prisma.campus.create({
      data: { name: `__t_refhlp_${ts}`, shortName: `__h${ts % 100000}`, status: 1 },
    });
    cleanup.push(() => prisma.campus.delete({ where: { id: campus.id } }));

    // 临时 student（refund 不直接挂 student，但 payment/order 需要）
    const student = await prisma.student.create({
      data: { name: `__t_refhlp_${ts}`, mobile: `199${String(ts).slice(-8)}`, campusId: campus.id },
    });
    cleanup.push(() => prisma.student.delete({ where: { id: student.id } }));

    // 临时 order（绑 campus，Extension 自动派生 organizationId）
    const order = await prisma.order.create({
      data: {
        no: `__T_O_${ts}`,
        studentId: student.id,
        campusId: campus.id,
        totalPrice: 100,
        payPrice: 100,
        status: 0,
        approvalStatus: 0,
      },
    });
    cleanup.push(() => prisma.order.delete({ where: { id: order.id } }));

    // 临时 payment（绑 order，Extension 派生）
    const payment = await prisma.payment.create({
      data: {
        no: `__T_P_${ts}`,
        orderId: order.id,
        price: 100,
        payMethod: "offline",
        status: 0,
      },
    });
    cleanup.push(() => prisma.payment.delete({ where: { id: payment.id } }));

    // ===== 各场景在 tx 内调 helper =====
    // M2.6 阶段 3：dev-test（HQ 兜底校验）→ runScopedTx 收敛裸事务，入口 bypass（resolveRefundOrgIdInTx 跨 org 解析）。
    await runWithRlsBypass(() => runScopedTx(async (tx) => {
      const c1 = await resolveRefundOrgIdInTx(tx, { campusId: campus.id });
      cases.push({ name: "campusId-only → campus.org", expected: hq.id, actual: c1, ok: c1 === hq.id });

      const c2 = await resolveRefundOrgIdInTx(tx, { paymentId: payment.id });
      cases.push({ name: "paymentId-only → payment.org", expected: hq.id, actual: c2, ok: c2 === hq.id });

      const c3 = await resolveRefundOrgIdInTx(tx, { orderId: order.id });
      cases.push({ name: "orderId-only → order.org", expected: hq.id, actual: c3, ok: c3 === hq.id });

      const c4 = await resolveRefundOrgIdInTx(tx, {});
      cases.push({ name: "no refs → HQ 兜底", expected: hq.id, actual: c4, ok: c4 === hq.id });

      const c5 = await resolveRefundOrgIdInTx(tx, { campusId: "non-existent-id", paymentId: payment.id });
      cases.push({ name: "campusId 不存在 → fallback paymentId", expected: hq.id, actual: c5, ok: c5 === hq.id });

      const c6 = await resolveRefundOrgIdInTx(tx, { campusId: "x", paymentId: "y", orderId: order.id });
      cases.push({ name: "campus+payment 不存在 → fallback orderId", expected: hq.id, actual: c6, ok: c6 === hq.id });

      const c7 = await resolveRefundOrgIdInTx(tx, { campusId: "x", paymentId: "y", orderId: "z" });
      cases.push({ name: "全部不存在 → HQ 兜底", expected: hq.id, actual: c7, ok: c7 === hq.id });
    }));

    // LIFO cleanup
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        await cleanup[i]();
      } catch (e) {
        console.error("[cleanup]", e instanceof Error ? e.message : e);
      }
    }

    const total = cases.length;
    const passed = cases.filter((c) => c.ok).length;
    return success({ cases, total, passed, allOk: passed === total });
  } catch (e) {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        await cleanup[i]();
      } catch {}
    }
    return serverError(e, "测试失败");
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
