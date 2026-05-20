import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

/**
 * POST /api/admin/backfill-organization-layer
 *
 * M0 加盟模式底层数据层回填（plan_franchise.md）：
 *  1. 确保「总部直营」Organization 存在（code='HQ' / type='direct'）
 *  2. 把所有 Campus.organizationId IS NULL 的设为 HQ.id
 *  3. 13 张业务表 organizationId IS NULL 的从 campus 推导回填
 *     - 9 张 A 类（有 campusId）：直接 JOIN campuses 推
 *     - 4 张 B 类（无 campusId）：通过 order/schedule/class 等前驱表推
 *  4. CourseSku 保持 null（语义=总部标准 SKU，全平台可见）
 *
 * 入参（body）：
 *  - { dryRun?: boolean = true }   默认 dry-run 仅统计待回填行数
 *  - dryRun=false 实际执行
 *
 * 出参：
 *  - { hqOrgId, dryRun, beforeCounts, updatedCounts }
 *
 * 仅 super_admin 可调
 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return error("FORBIDDEN", "仅 super_admin 可调用回填", 403);
    }
    const body = await request.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false;

    // 1. 确保 HQ Organization 存在
    let hqOrg = await prisma.organization.findUnique({ where: { code: "HQ" } });
    if (!hqOrg && !dryRun) {
      hqOrg = await prisma.organization.create({
        data: {
          code: "HQ",
          name: "本乐戏剧教育总部",
          shortName: "总部",
          type: "direct",
          status: 1,
          dataOwnership: "hq_only",
        },
      });
    }
    const hqOrgId = hqOrg?.id ?? "<pending-create>";

    // 2. 统计待回填行数（before）— 总是先扫一遍
    const beforeCounts = await countNullOrganizationIds();

    let updatedCounts: Record<string, number> = {};
    if (!dryRun) {
      if (!hqOrg) {
        return error("INTERNAL_ERROR", "HQ Organization 创建失败", 500);
      }
      updatedCounts = await executeBackfill(hqOrg.id);
    }

    return success({
      hqOrgId,
      dryRun,
      hqCreated: !dryRun && beforeCounts.hqExisted === 0,
      beforeCounts,
      updatedCounts,
      note: dryRun
        ? "dry-run 模式：未执行任何写入。传 { dryRun: false } 实际执行。"
        : "执行完成。再次调用 dry-run 验证所有计数应为 0。",
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "回填失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/**
 * 扫描 14 张表中 organizationId IS NULL 的行数（不写入）
 */
async function countNullOrganizationIds() {
  const [
    hqExisted,
    campuses,
    leads,
    visits,
    students,
    orders,
    refunds,
    classes,
    schedules,
    classHours,
    payments,
    agreements,
    attendances,
    homeworks,
  ] = await Promise.all([
    prisma.organization.count({ where: { code: "HQ" } }),
    prisma.campus.count({ where: { organizationId: null } }),
    prisma.lead.count({ where: { organizationId: null } }),
    prisma.visit.count({ where: { organizationId: null } }),
    prisma.student.count({ where: { organizationId: null } }),
    prisma.order.count({ where: { organizationId: null } }),
    prisma.refund.count({ where: { organizationId: null } }),
    prisma.class.count({ where: { organizationId: null } }),
    prisma.schedule.count({ where: { organizationId: null } }),
    prisma.classHour.count({ where: { organizationId: null } }),
    prisma.payment.count({ where: { organizationId: null } }),
    prisma.agreement.count({ where: { organizationId: null } }),
    prisma.attendance.count({ where: { organizationId: null } }),
    prisma.homework.count({ where: { organizationId: null } }),
  ]);
  return {
    hqExisted,
    campuses,
    leads,
    visits,
    students,
    orders,
    refunds,
    classes,
    schedules,
    classHours,
    payments,
    agreements,
    attendances,
    homeworks,
  };
}

/**
 * 实际执行回填。顺序很重要：先 Campus → 再 A 类（有 campusId） → 再 B 类（依赖前驱表已回填）
 */
async function executeBackfill(hqOrgId: string): Promise<Record<string, number>> {
  const result: Record<string, number> = {};

  // 1. Campus → HQ
  const campuses = await prisma.$executeRaw`
    UPDATE campuses SET "organizationId" = ${hqOrgId} WHERE "organizationId" IS NULL
  `;
  result.campuses = Number(campuses);

  // 2. A 类 9 张表：从 campus 推导
  const aClass: Array<{ table: string; key: string }> = [
    { table: "leads", key: "leads" },
    { table: "visits", key: "visits" },
    { table: "students", key: "students" },
    { table: "orders", key: "orders" },
    // refunds 单独处理（campusId 多为 NULL，要兜底从 payment 推）
    { table: "classes", key: "classes" },
    { table: "schedules", key: "schedules" },
    { table: "class_hours", key: "classHours" },
  ];
  for (const { table, key } of aClass) {
    // Prisma 限制：表名不能参数化，所以用模板字面量。表名来自硬编码白名单，无注入风险。
    const sql = `UPDATE "${table}" t SET "organizationId" = c."organizationId" FROM campuses c WHERE t."campusId" = c.id AND t."organizationId" IS NULL`;
    const count = await prisma.$executeRawUnsafe(sql);
    result[key] = Number(count);
  }

  // 3. B 类 4 张表：从前驱表推导
  // Payment：三路径（orderId / depositId / 孤儿兜底挂 HQ）
  const paymentsFromOrder = await prisma.$executeRaw`
    UPDATE payments p SET "organizationId" = o."organizationId"
    FROM orders o WHERE p."orderId" = o.id AND p."organizationId" IS NULL
  `;
  const paymentsFromDeposit = await prisma.$executeRaw`
    UPDATE payments p SET "organizationId" = c."organizationId"
    FROM deposits d, campuses c
    WHERE p."depositId" = d.id AND d."campusId" = c.id AND p."organizationId" IS NULL
  `;
  // 孤儿 payment（无 orderId 无 depositId，通常是 status=30 的脏数据残骸）兜底挂 HQ
  const paymentsOrphan = await prisma.$executeRaw`
    UPDATE payments SET "organizationId" = ${hqOrgId}
    WHERE "organizationId" IS NULL
  `;
  result.payments = Number(paymentsFromOrder) + Number(paymentsFromDeposit) + Number(paymentsOrphan);

  // Refund：先 campus 推，再 payment 推（按期退/审批拒退等 campusId 可能为 NULL）
  const refundsFromCampus = await prisma.$executeRaw`
    UPDATE refunds r SET "organizationId" = c."organizationId"
    FROM campuses c WHERE r."campusId" = c.id AND r."organizationId" IS NULL
  `;
  const refundsFromPayment = await prisma.$executeRaw`
    UPDATE refunds r SET "organizationId" = p."organizationId"
    FROM payments p WHERE r."paymentId" = p.id AND r."organizationId" IS NULL
  `;
  // 兜底（refunds 已在 A 类循环中处理了 campus 推导，这里覆盖最终结果）
  result.refunds = Number(refundsFromCampus) + Number(refundsFromPayment);

  // Agreement：从 order 推导
  const agreements = await prisma.$executeRaw`
    UPDATE agreements a SET "organizationId" = o."organizationId"
    FROM orders o WHERE a."orderId" = o.id AND a."organizationId" IS NULL
  `;
  result.agreements = Number(agreements);

  // Attendance：从 schedule 推导
  const attendances = await prisma.$executeRaw`
    UPDATE attendances a SET "organizationId" = s."organizationId"
    FROM schedules s WHERE a."scheduleId" = s.id AND a."organizationId" IS NULL
  `;
  result.attendances = Number(attendances);

  // Homework：从 class 推导
  const homeworks = await prisma.$executeRaw`
    UPDATE homeworks h SET "organizationId" = c."organizationId"
    FROM classes c WHERE h."classId" = c.id AND h."organizationId" IS NULL
  `;
  result.homeworks = Number(homeworks);

  return result;
}

export const POST = withAuth(handlePost);
