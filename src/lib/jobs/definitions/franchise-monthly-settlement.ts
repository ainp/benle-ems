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
import { franchiseCronPayloadSchema } from "@/schemas/franchise-settlement";
import type { JobInvocationContext } from "@/lib/jobs/catalog";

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

interface SettlementResult {
  orgId: string;
  orgCode: string;
  orgName: string;
  status: "generated" | "already_exists" | "no_agreement" | "failed";
  message?: string;
}

export async function runFranchiseMonthlySettlement(
  payload?: Record<string, unknown>,
  ctx?: JobInvocationContext,
): Promise<void> {
  // 严格 Zod 校验：拼写错误/类型错误直接抛错（防 dryRun:"true" 退化为 false → 真发通知/写月结）
  const parsed = franchiseCronPayloadSchema.safeParse(payload ?? {});
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("；");
    throw new Error(`非法 payload — ${detail}（合法字段：periodMonth=YYYY-MM、dryRun=boolean、organizationIds=string[]、confirmFullRun=boolean）`);
  }
  const { periodMonth: payloadPeriod, dryRun: payloadDryRun, organizationIds: payloadOrgIds, confirmFullRun: payloadConfirm } = parsed.data;
  const periodMonth = payloadPeriod ?? previousMonth();
  const dryRun = payloadDryRun === true;
  const filterOrgIds = payloadOrgIds ?? null;
  const confirmFullRun = payloadConfirm === true;

  // Codex v8 守卫：手动触发（job.name 以 :manual 结尾）+ 空 payload 会静默走全量真跑（默认 periodMonth=上月、全量生成所有加盟商月结）。
  // 要求手动触发时显式三选一：dryRun=true（沙箱）/ organizationIds 非空（白名单）/ confirmFullRun=true（显式承担全量真跑责任）。
  const isManual = ctx?.jobName?.endsWith(":manual") === true;
  const hasOrgFilter = Array.isArray(filterOrgIds) && filterOrgIds.length > 0;
  if (isManual && !dryRun && !hasOrgFilter && !confirmFullRun) {
    throw new Error(
      "手动触发拒绝静默全量真跑 — 请显式声明 payload 三选一：" +
        "{dryRun:true}（沙箱预演）/ {organizationIds:[...]}（白名单补跑）/ {confirmFullRun:true}（确认对全部活跃加盟商生成月结+发通知，慎用）",
    );
  }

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
