/**
 * BullMQ job：每月 1 号 03:00 自动扫上月所有加盟商月结，检测营收异常（同比/环比 ±20%）
 *
 * 时序：紧接 franchise-monthly-settlement (02:00) 之后，确保月结表已落库
 *
 * 设计：
 *  - 扫该月份所有 settlement（不限 status，已确认/已付款的也可能有异常需事后告警）
 *  - 单 settlement 失败 try/catch 不阻塞其他主体；末尾给 super_admin 汇总站内消息
 *  - 异常通知：HQ（super_admin ∪ hq_finance）+ 该 org 的 franchisee_owner/franchisee_admin
 *
 * 幂等：
 *  - 单 settlement 的 anomaly 通知幂等键 = (type='franchise_revenue_anomaly', relatedId='anomaly:<settlementId>')
 *  - HQ 通知用 notifyHqFinance 内置 (type, relatedId) 一次性建
 *  - franchisee 端 per-user 检查 body.path['settlementId']
 *  - cron 重跑：阈值不变时已发过的不会重发；阈值改大可能让一些原触发的 settlement 改为不触发（噪声减少）
 *
 * Payload：
 *  - periodMonth?: 'YYYY-MM' — 覆盖默认「上月」（补跑/历史回溯）
 *  - dryRun?: boolean — 仅检测打印命中明细，不发通知（prod smoke 用）
 *  - organizationIds?: string[] — 仅检测指定主体（白名单）
 *
 * Runbook：
 *  - 收到误报：改 SystemConfig franchise_anomaly.threshold（默认 0.2 = 20%）
 *  - 收到漏报：改 SystemConfig franchise_anomaly.base_amount_cents（默认 100000 = ¥1000）
 *  - 单独补跑：/admin/jobs → franchise-revenue-anomaly → 传 payload {periodMonth:'YYYY-MM'}
 */

import { runAnomalyDetectionForPeriod } from "@/services/franchise-revenue-anomaly.service";
import { notifyAdmins } from "@/lib/notifications/notify-admins";
import { franchiseCronPayloadSchema } from "@/schemas/franchise-settlement";
import type { JobInvocationContext } from "@/lib/jobs/catalog";

/** 上月 YYYY-MM（按 Asia/Shanghai 计算，与 franchise-monthly-settlement 共享同一语义） */
function previousMonth(now: Date = new Date()): string {
  const sh = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  const year = sh.getFullYear();
  const monthIdx0 = sh.getMonth();
  const targetYear = monthIdx0 === 0 ? year - 1 : year;
  const targetMonth1 = monthIdx0 === 0 ? 12 : monthIdx0;
  return `${targetYear}-${String(targetMonth1).padStart(2, "0")}`;
}

export async function runFranchiseRevenueAnomaly(
  payload?: Record<string, unknown>,
  ctx?: JobInvocationContext,
): Promise<void> {
  // 严格 Zod 校验：任何字段类型不对或拼写错误直接抛错（防 dryRun:"true" 退化为 false 发真通知；
  // 防 organizationIds:"abc" 退化为全量扫描）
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

  // Codex v8 守卫：手动触发（job.name 以 :manual 结尾）+ 空 payload 会静默走全量真跑（默认 periodMonth=上月、全量扫所有加盟商、真发告警通知）。
  // 要求手动触发时显式三选一：dryRun=true（沙箱）/ organizationIds 非空（白名单）/ confirmFullRun=true（显式承担全量真跑责任）。
  const isManual = ctx?.jobName?.endsWith(":manual") === true;
  const hasOrgFilter = Array.isArray(filterOrgIds) && filterOrgIds.length > 0;
  if (isManual && !dryRun && !hasOrgFilter && !confirmFullRun) {
    throw new Error(
      "手动触发拒绝静默全量真跑 — 请显式声明 payload 三选一：" +
        "{dryRun:true}（沙箱预演）/ {organizationIds:[...]}（白名单补跑）/ {confirmFullRun:true}（确认对全部加盟商真发告警通知，慎用）",
    );
  }

  const prefix = dryRun ? "[job:franchise-revenue-anomaly][DRY-RUN]" : "[job:franchise-revenue-anomaly]";
  console.log(`${prefix} 开始扫 period=${periodMonth} ${filterOrgIds ? `orgIds=${JSON.stringify(filterOrgIds)}` : "（全量）"}`);

  const summary = await runAnomalyDetectionForPeriod(periodMonth, {
    organizationIds: filterOrgIds,
    dryRun,
  });

  // dryRun 不发汇总，避免污染 super_admin 通知
  if (dryRun) {
    console.log(`${prefix} 完成（零副作用）`);
    return;
  }

  // 汇总告警：触发 ≥ 1 即推 super_admin 一条
  if (summary.triggered > 0) {
    await notifyAdmins({
      type: "franchise_revenue_anomaly_summary",
      title: `${periodMonth} 加盟商营收异常汇总：${summary.triggered} 主体触发告警`,
      body: {
        periodMonth,
        scanned: summary.scanned,
        triggered: summary.triggered,
        notified: summary.notified,
        skipped: summary.skipped,
        triggeredList: summary.triggeredDetails.map((d) => ({
          orgCode: d.orgCode,
          orgName: d.orgName,
          settlementId: d.settlementId,
          dimensions: d.dimensions.map((dim) => ({
            dimension: dim.dimension,
            prevPeriodMonth: dim.prevPeriodMonth,
            prevGrossRevenueCents: dim.prevGrossRevenueCents,
            deltaRate: dim.deltaRate,
            triggered: dim.triggered,
          })),
        })),
        link: "/admin/franchise/settlements",
        actionHint: "请逐一核对触发告警的加盟商月结；如属正常波动请在系统设置调整阈值（franchise_anomaly.threshold）",
      },
      relatedType: "franchise_revenue_anomaly_cron",
      // 同月份多次手动触发也只汇总一次（小时粒度区分，便于补跑同日不被合并）
      relatedId: `${periodMonth}:${new Date().toISOString().slice(0, 13)}`,
      roleCodes: ["super_admin"],
    });
  }
}

// 测试导出
export const computePreviousMonthForAnomalyTest = previousMonth;
