// M1.2 B 路径：14 张多租户表 organizationId NULL 监控
//
// 背景：M1.2 决定保留 schema nullable（lessons #182），不切 DB NOT NULL，
//   靠 Prisma Client Extension（M1.1）+ 未来 RLS policy（M1.3）兜底。
//
// 风险：若某条写入路径绕过 Extension（如 raw SQL / 第三方 ORM / 历史代码遗漏），
//   organizationId 会以 NULL 落库 → RLS policy "= current_setting" 时不可见、
//   等价数据丢失。本 cron 每小时全量扫描，发现 NULL 立即告警 super_admin。
//
// 告警通道：Notification 表（type='org_null_alert'）→ 站内消息推送给所有 super_admin
//   幂等：同小时同表只推一条（relatedId='YYYY-MM-DDTHH'）

import { prisma } from "@/lib/prisma";

const MONITORED_TABLES = [
  "campuses", "leads", "visits", "students", "orders",
  "agreements", "payments", "refunds", "classes",
  "schedules", "attendances", "homeworks", "class_hours",
  "merchant_accounts", // P1 支付多商户化（收款账户隔离）
  "inter_entity_settlements", // P2-B 跨实体清分台账（同 org 代收往来款隔离）
] as const;

interface NullCountRow {
  table_name: string;
  null_count: bigint;
}

export async function monitorOrganizationNull(): Promise<void> {
  const unions = MONITORED_TABLES
    .map((t) => `SELECT '${t}'::text AS table_name, count(*)::bigint AS null_count FROM "${t}" WHERE "organizationId" IS NULL`)
    .join(" UNION ALL ");
  const rows = await prisma.$queryRawUnsafe<NullCountRow[]>(unions);

  const offenders = rows.filter((r) => Number(r.null_count) > 0);
  if (offenders.length === 0) {
    console.log(`[monitor-organization-null] ✅ ${MONITORED_TABLES.length} 表 NULL count 全 0`);
    return;
  }

  console.warn(
    "[monitor-organization-null] ⚠️ NULL 残留：",
    offenders.map((r) => `${r.table_name}=${r.null_count}`).join(", "),
  );

  // 拉 super_admin user 列表
  const superAdmins = await prisma.user.findMany({
    where: { userRoles: { some: { role: { code: "super_admin" } } } },
    select: { id: true },
  });
  if (superAdmins.length === 0) return;

  // 幂等 key：YYYY-MM-DDTHH（小时粒度）
  const now = new Date();
  const hourKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}T${String(now.getUTCHours()).padStart(2, "0")}`;

  // 检查本小时是否已推过（任一 super_admin 收到过即认为已发）
  const existing = await prisma.notification.findFirst({
    where: { type: "org_null_alert", relatedType: "monitor-organization-null", relatedId: hourKey },
    select: { id: true },
  });
  if (existing) return;

  await prisma.notification.createMany({
    data: superAdmins.map((u) => ({
      userId: u.id,
      type: "org_null_alert",
      title: "⚠️ 多租户字段 NULL 告警",
      body: {
        offenders: offenders.map((r) => ({ table: r.table_name, count: Number(r.null_count) })),
        hint: "调用 POST /api/admin/backfill-organization-layer { dryRun:false } 立即修复",
      },
      relatedType: "monitor-organization-null",
      relatedId: hourKey,
    })),
  });
}
