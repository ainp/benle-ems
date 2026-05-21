/**
 * BullMQ job：每月 1 号 02:00 自动生成所有活跃加盟商的「上月」月度分润
 *
 * 设计：
 *  - 扫 type=franchisee + status=1 + deletedAt=null
 *  - 遍历调 generateSettlement(orgId, periodMonth=上月, force=false)
 *  - 单 org 失败 try/catch 不阻塞其他主体；末尾给 super_admin 汇总站内消息
 *  - 系统 scope：isHq=true, isHqFinance=true, orgScopeAll 隐含（service 内部仅看 isHqFinance/orgIds）
 *
 * 幂等：service `(orgId, periodMonth)` 唯一约束 + force=false → 已存在则抛 ALREADY_EXISTS，
 *      正常跑算 noop（计入 already-exists 列表，不视为失败）
 *
 * Payload：
 *  - periodMonth?: 'YYYY-MM' — 覆盖默认「上月」用于补跑
 *  - dryRun?: boolean — 仅扫主体打印计数，不调 service 不写库不发通知（prod smoke 用）
 *  - organizationIds?: string[] — 仅处理指定主体（白名单补跑，避免一次跑全量）
 *
 * Runbook：失败 org 列表见 super_admin 站内消息（type=franchise_settlement_cron_summary）；
 *         单独补跑：/admin/franchise/settlements → 生成本月月结 → 选目标 org（人工兜底）
 */

import { prisma } from "@/lib/prisma";
import {
  generateSettlement,
  ensurePendingSettlementNotification,
  FranchiseSettlementError,
} from "@/services/franchise-settlement.service";
import { notifyAdmins } from "@/lib/notifications/notify-admins";
import { generateSettlementSchema } from "@/schemas/franchise-settlement";

const cronPeriodMonthSchema = generateSettlementSchema.pick({ periodMonth: true });

/** 上月 YYYY-MM（按 Asia/Shanghai 计算，刚跨月 cron 拿到上一日历月） */
function previousMonth(now: Date = new Date()): string {
  // toLocaleString 拿 Asia/Shanghai 年月日
  const sh = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  const year = sh.getFullYear();
  const monthIdx0 = sh.getMonth(); // 0..11
  // 上月：if 当前 1 月 → 上年 12 月，否则 month-1
  const targetYear = monthIdx0 === 0 ? year - 1 : year;
  const targetMonth1 = monthIdx0 === 0 ? 12 : monthIdx0; // 1..12
  return `${targetYear}-${String(targetMonth1).padStart(2, "0")}`;
}

function resolvePeriodMonth(payload?: Record<string, unknown>): string {
  if (!payload || payload.periodMonth === undefined) return previousMonth();

  const parsed = cronPeriodMonthSchema.safeParse({ periodMonth: payload.periodMonth });
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => i.message).join("；") || "月份范围必须是 01-12";
    throw new Error(`非法 periodMonth=${String(payload.periodMonth)}，必须为 YYYY-MM 且月份范围为 01-12。${detail}`);
  }
  return parsed.data.periodMonth;
}

interface SettlementResult {
  orgId: string;
  orgCode: string;
  orgName: string;
  status: "generated" | "already_exists" | "no_agreement" | "failed";
  message?: string;
}

export async function runFranchiseMonthlySettlement(payload?: Record<string, unknown>): Promise<void> {
  const periodMonth = resolvePeriodMonth(payload);
  const dryRun = payload?.dryRun === true;
  const filterOrgIds = Array.isArray(payload?.organizationIds)
    ? (payload?.organizationIds as unknown[]).filter((x): x is string => typeof x === "string")
    : null;

  const where: Record<string, unknown> = { type: "franchisee", status: 1, deletedAt: null };
  if (filterOrgIds) where.id = { in: filterOrgIds.length > 0 ? filterOrgIds : ["__NO_ORG__"] };

  const orgs = await prisma.organization.findMany({
    where,
    select: { id: true, code: true, name: true },
    orderBy: { code: "asc" },
  });

  const prefix = dryRun ? "[job:franchise-monthly-settlement][DRY-RUN]" : "[job:franchise-monthly-settlement]";

  if (orgs.length === 0) {
    console.log(`${prefix} 无活跃加盟商（filter=${filterOrgIds ? JSON.stringify(filterOrgIds) : "all"}），period=${periodMonth} 跳过`);
    return;
  }

  console.log(`${prefix} 开始处理 ${orgs.length} 加盟商，period=${periodMonth}`);

  // dryRun：仅打印将要处理的主体，绝不调 service / 不写库 / 不发通知（prod smoke 安全通路验证）
  if (dryRun) {
    for (const org of orgs) {
      console.log(`${prefix}   - ${org.code} / ${org.name} (id=${org.id})`);
    }
    console.log(`${prefix} 完成（零副作用，未生成任何月结/通知）`);
    return;
  }

  const systemScope = {
    isHq: true,
    isHqFinance: true,
    orgIds: [] as string[],
    userId: "system:cron-franchise-monthly-settlement",
  };

  const results: SettlementResult[] = [];

  for (const org of orgs) {
    try {
      await generateSettlement({ organizationId: org.id, periodMonth, force: false }, systemScope);
      results.push({ orgId: org.id, orgCode: org.code, orgName: org.name, status: "generated" });
    } catch (e) {
      if (e instanceof FranchiseSettlementError) {
        if (e.code === "ALREADY_EXISTS") {
          const existing = await prisma.franchiseSettlement.findUnique({
            where: { organizationId_periodMonth: { organizationId: org.id, periodMonth } },
            select: { id: true },
          });
          if (existing) {
            await ensurePendingSettlementNotification(existing.id);
          }
          results.push({ orgId: org.id, orgCode: org.code, orgName: org.name, status: "already_exists", message: e.message });
          continue;
        }
        if (e.code === "VALIDATION_ERROR" && e.message.includes("无生效加盟协议")) {
          results.push({ orgId: org.id, orgCode: org.code, orgName: org.name, status: "no_agreement", message: e.message });
          continue;
        }
      }
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`${prefix} ${org.code}/${org.name} 失败：${msg}`);
      results.push({ orgId: org.id, orgCode: org.code, orgName: org.name, status: "failed", message: msg });
    }
  }

  const generated = results.filter((r) => r.status === "generated");
  const alreadyExists = results.filter((r) => r.status === "already_exists");
  const noAgreement = results.filter((r) => r.status === "no_agreement");
  const failed = results.filter((r) => r.status === "failed");

  console.log(
    `${prefix} period=${periodMonth} 完成：` +
      `生成=${generated.length} / 已存在=${alreadyExists.length} / 无协议=${noAgreement.length} / 失败=${failed.length}`,
  );

  // 汇总告警：只要存在 failed 或 no_agreement，就推 super_admin 一条站内消息
  // 全成功（含 already_exists）静默，避免噪音
  if (failed.length > 0 || noAgreement.length > 0) {
    await notifyAdmins({
      type: "franchise_settlement_cron_summary",
      title: `${periodMonth} 加盟商月结 cron 汇总：失败 ${failed.length} / 无协议 ${noAgreement.length}`,
      body: {
        periodMonth,
        generatedCount: generated.length,
        alreadyExistsCount: alreadyExists.length,
        noAgreementList: noAgreement.map((r) => ({ orgCode: r.orgCode, orgName: r.orgName, message: r.message })),
        failedList: failed.map((r) => ({ orgCode: r.orgCode, orgName: r.orgName, message: r.message })),
        link: "/admin/jobs",
        actionHint: "请到「加盟分润」核对失败列表，确认无协议主体是否需补签后手动补跑",
      },
      relatedType: "franchise_settlement_cron",
      // 幂等键 = period + 小时（同月份重跑可重发新汇总，但同一次 cron 触发幂等）
      relatedId: `${periodMonth}:${new Date().toISOString().slice(0, 13)}`,
      roleCodes: ["super_admin"],
    });
  }
}

export const computePreviousMonthForTest = previousMonth;
