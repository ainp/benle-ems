import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";

/**
 * POST /api/admin/backfill-organization-layer
 *
 * M0 加盟模式底层数据层回填（plan_franchise.md）：
 *  1. 确保「总部直营」Organization 存在（code='HQ' / type='direct'）
 *  2. 把所有 Campus.organizationId IS NULL 的设为 HQ.id
 *  3. 13 张业务表 organizationId IS NULL 的从前驱表推导回填
 *     - 7 张 A 类（有 campusId）：直接 JOIN campuses 推
 *     - 5 张 B 类（无 campusId / campusId 多为 NULL）：通过 order/schedule/class/payment 等前驱表推 + HQ 兜底
 *  4. CourseSku 保持 null（语义=总部标准 SKU，全平台可见）
 *
 * 入参（body）：
 *  - { dryRun?: boolean = true }   默认 dry-run 仅统计待回填行数
 *  - dryRun=false 实际执行
 *
 * 出参：
 *  - { hqOrgId, dryRun, beforeCounts, updatedCounts }
 *    dryRun=true 且 HQ 不存在时 hqOrgId=null
 *
 * 仅 super_admin 可调
 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return forbidden("仅 super_admin 可调用回填");
    }
    const body = await request.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false;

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

    const beforeCounts = await countNullOrganizationIds();

    let updatedCounts: BackfillCounts | Record<string, never> = {};
    if (!dryRun && hqOrg) {
      updatedCounts = await executeBackfill(hqOrg.id);
    }

    return success({
      hqOrgId: hqOrg?.id ?? null,
      dryRun,
      hqCreated: !dryRun && beforeCounts.hqExisted === 0,
      beforeCounts,
      updatedCounts,
      note: dryRun
        ? "dry-run 模式：未执行任何写入。传 { dryRun: false } 实际执行。"
        : "执行完成。再次调用 dry-run 验证所有计数应为 0。",
    });
  } catch (e) {
    return serverError(e, "回填失败");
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

export interface BackfillCounts {
  campuses: number;
  leads: number;
  visits: number;
  students: number;
  orders: number;
  classes: number;
  schedules: number;
  classHours: number;
  payments: number;
  refunds: number;
  agreements: number;
  attendances: number;
  homeworks: number;
}

/**
 * 实际执行回填。顺序很重要：先 Campus → 再 A 类（有 campusId） → 再 B 类（依赖前驱表已回填）
 *
 * Why 顺序敏感：B 类（payments/refunds/agreements/attendances/homeworks）的 JOIN 源
 * 是 A 类已回填后的 organizationId 字段；A 类 UPDATE 必须先完成。
 * Why payments 三路径不能改成"先孤儿挂 HQ"：fromOrder/fromDeposit 都带
 * `IS NULL` 守卫，孤儿先挂 HQ 后会让本应继承校区组织的 payment 永久锁在 HQ。
 */
async function executeBackfill(hqOrgId: string): Promise<BackfillCounts> {
  const campuses = await prisma.$executeRaw`
    UPDATE campuses SET "organizationId" = ${hqOrgId} WHERE "organizationId" IS NULL
  `;

  const aClass: Array<{ table: string; key: keyof BackfillCounts }> = [
    { table: "leads", key: "leads" },
    { table: "visits", key: "visits" },
    { table: "students", key: "students" },
    { table: "orders", key: "orders" },
    { table: "classes", key: "classes" },
    { table: "schedules", key: "schedules" },
    { table: "class_hours", key: "classHours" },
  ];
  const aCounts: Partial<BackfillCounts> = {};
  for (const { table, key } of aClass) {
    // 表名不能参数化（Prisma 限制），表名来自硬编码白名单无注入风险
    const sql = `UPDATE "${table}" t SET "organizationId" = c."organizationId" FROM campuses c WHERE t."campusId" = c.id AND t."organizationId" IS NULL`;
    const count = await prisma.$executeRawUnsafe(sql);
    aCounts[key] = Number(count) as never;
  }

  const paymentsFromOrder = await prisma.$executeRaw`
    UPDATE payments p SET "organizationId" = o."organizationId"
    FROM orders o WHERE p."orderId" = o.id AND p."organizationId" IS NULL
  `;
  const paymentsFromDeposit = await prisma.$executeRaw`
    UPDATE payments p SET "organizationId" = c."organizationId"
    FROM deposits d, campuses c
    WHERE p."depositId" = d.id AND d."campusId" = c.id AND p."organizationId" IS NULL
  `;
  // 孤儿 payment（无 orderId 无 depositId）兜底挂 HQ —— 必须放最后，否则会污染本应继承校区组织的行
  const paymentsOrphan = await prisma.$executeRaw`
    UPDATE payments SET "organizationId" = ${hqOrgId}
    WHERE "organizationId" IS NULL
  `;
  if (Number(paymentsOrphan) > 0) {
    console.warn(`[backfill-organization-layer] payments 孤儿兜底挂 HQ: ${Number(paymentsOrphan)} 行`);
  }

  // Refund.campusId 设计上 nullable（按期退/审批拒退/对账金额不符场景）— campus 推完后剩余按 paymentId 兜底
  const refundsFromCampus = await prisma.$executeRaw`
    UPDATE refunds r SET "organizationId" = c."organizationId"
    FROM campuses c WHERE r."campusId" = c.id AND r."organizationId" IS NULL
  `;
  const refundsFromPayment = await prisma.$executeRaw`
    UPDATE refunds r SET "organizationId" = p."organizationId"
    FROM payments p WHERE r."paymentId" = p.id AND r."organizationId" IS NULL
  `;
  // 孤儿 refund（无 campusId 无 paymentId）兜底挂 HQ —— 仿 payments 第三步；
  // Why：按期退/审批拒退/对账金额不符场景下 schema 允许两 FK 同时空，否则 backfill 验证无法达到「13 表全 0」
  const refundsOrphan = await prisma.$executeRaw`
    UPDATE refunds SET "organizationId" = ${hqOrgId}
    WHERE "organizationId" IS NULL
  `;
  if (Number(refundsOrphan) > 0) {
    console.warn(`[backfill-organization-layer] refunds 孤儿兜底挂 HQ: ${Number(refundsOrphan)} 行`);
  }

  const agreements = await prisma.$executeRaw`
    UPDATE agreements a SET "organizationId" = o."organizationId"
    FROM orders o WHERE a."orderId" = o.id AND a."organizationId" IS NULL
  `;

  const attendances = await prisma.$executeRaw`
    UPDATE attendances a SET "organizationId" = s."organizationId"
    FROM schedules s WHERE a."scheduleId" = s.id AND a."organizationId" IS NULL
  `;

  const homeworks = await prisma.$executeRaw`
    UPDATE homeworks h SET "organizationId" = c."organizationId"
    FROM classes c WHERE h."classId" = c.id AND h."organizationId" IS NULL
  `;

  return {
    campuses: Number(campuses),
    leads: aCounts.leads ?? 0,
    visits: aCounts.visits ?? 0,
    students: aCounts.students ?? 0,
    orders: aCounts.orders ?? 0,
    classes: aCounts.classes ?? 0,
    schedules: aCounts.schedules ?? 0,
    classHours: aCounts.classHours ?? 0,
    payments: Number(paymentsFromOrder) + Number(paymentsFromDeposit) + Number(paymentsOrphan),
    refunds: Number(refundsFromCampus) + Number(refundsFromPayment) + Number(refundsOrphan),
    agreements: Number(agreements),
    attendances: Number(attendances),
    homeworks: Number(homeworks),
  };
}

export const POST = withAuth(handlePost);
