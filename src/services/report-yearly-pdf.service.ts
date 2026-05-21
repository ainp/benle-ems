/**
 * PDF 经营年报。
 *
 * 在周报基础上新增：
 *   1. 12 个月营收趋势表（getRevenueTimeline 按月聚合天然适用）
 *   2. 校区年度 Top 10 + 销售年度 Top 10（量级翻倍展示）
 * 数据源全部复用现有 service。
 */

import { renderPdf } from "./pdf-render.service";
import { getExecDashboard, getCampusMatrix, getRevenueTimeline, getReconcileAnomalies } from "./report-exec.service";
import { getSalesLeaderboard } from "./report-sales.service";
import { yuan, escapeHtml, ymd } from "./report-pdf-helpers";
import type { DateRange } from "@/lib/date-range";

/** 把 timeline 补成 12 个月（缺月 earned=0），month 字符串形如 "2025-03" */
function fillTwelveMonths(year: number, points: Array<{ month: string; earned: number }>): Array<{ month: string; earned: number }> {
  const map = new Map(points.map((p) => [p.month, p.earned]));
  const out: Array<{ month: string; earned: number }> = [];
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, "0")}`;
    out.push({ month: key, earned: map.get(key) ?? 0 });
  }
  return out;
}

export interface YearlyPdfOptions {
  range: DateRange;
  campusId?: string;
}

export async function buildYearlyPdf(opts: YearlyPdfOptions): Promise<Buffer> {
  const [dashboard, matrix, leaderboard, anomalies, timeline] = await Promise.all([
    getExecDashboard(opts),
    getCampusMatrix(opts.range),
    getSalesLeaderboard(opts.range, opts.campusId),
    getReconcileAnomalies(opts),
    // 年报 PDF 由 cron 触发，系统级跨 org（M2.2-ii 加盟模式：orgScopeAll=true 看所有 Organization）
    getRevenueTimeline(opts.range, opts.campusId, { orgScopeAll: true, orgIds: [] }),
  ]);

  const year = opts.range.from.getFullYear();
  const months = fillTwelveMonths(year, timeline);
  const totalEarned = months.reduce((sum, m) => sum + m.earned, 0);
  const maxEarned = Math.max(1, ...months.map((m) => m.earned));

  const matrixTop10 = matrix.slice(0, 10);
  const leaderboardTop10 = leaderboard.slice(0, 10);

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>EMS 经营年报 ${year}</title>
<style>
  body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; padding: 32px 36px; color: #0f172a; }
  h1 { margin: 0 0 4px 0; font-size: 28px; color: #b45309; }
  .meta { color: #64748b; font-size: 12px; margin-bottom: 18px; }
  h2 { font-size: 16px; margin: 22px 0 10px 0; border-left: 3px solid #b45309; padding-left: 8px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; }
  .kpi .lbl { color: #64748b; font-size: 11px; }
  .kpi .val { font-size: 22px; font-weight: 600; margin-top: 2px; }
  .kpi .hint { color: #94a3b8; font-size: 11px; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
  th, td { border: 1px solid #e2e8f0; padding: 5px 8px; }
  th { background: #f1f5f9; text-align: left; font-weight: 600; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .bar-cell { width: 40%; padding: 5px 8px; }
  .bar { height: 10px; background: linear-gradient(90deg, #f59e0b, #b45309); border-radius: 2px; }
  .alert { color: #dc2626; font-weight: 600; }
  .footer { color: #94a3b8; font-size: 10px; margin-top: 24px; text-align: center; }
</style>
</head>
<body>
  <h1>本乐戏剧教育 · 经营年报 ${year}</h1>
  <div class="meta">
    统计周期：${ymd(opts.range.from)} ~ ${ymd(opts.range.to)}（自然年 ${year}）　|　校区：${opts.campusId ? escapeHtml(opts.campusId) : "全部"}　|　生成时间：${new Date().toLocaleString("zh-CN")}
  </div>

  <h2>全年核心 KPI</h2>
  <div class="kpi-grid">
    <div class="kpi"><div class="lbl">全年已对账营收</div><div class="val">${yuan(dashboard.reconciledRevenue)}</div><div class="hint">${dashboard.reconciledCount} 单</div></div>
    <div class="kpi"><div class="lbl">在途资金（年末）</div><div class="val">${yuan(dashboard.inFlightAmount)}</div><div class="hint">${dashboard.inFlightCount} 单</div></div>
    <div class="kpi"><div class="lbl">在读学生（年末）</div><div class="val">${dashboard.activeStudentCount}</div><div class="hint">ClassStudent status=1</div></div>
    <div class="kpi"><div class="lbl">全年课消</div><div class="val">${dashboard.monthPeriodsConsumed}</div><div class="hint">课时</div></div>
    <div class="kpi"><div class="lbl">续费率</div><div class="val">${dashboard.renewOrderRate.toFixed(1)}%</div><div class="hint">订单维度</div></div>
    <div class="kpi"><div class="lbl">全年新增订单</div><div class="val">${dashboard.reconciledCount + dashboard.inFlightCount}</div><div class="hint">已对账+在途</div></div>
  </div>

  <h2>12 个月营收趋势（确认口径）</h2>
  <table>
    <thead><tr><th>月份</th><th class="num">确认营收</th><th>占比</th></tr></thead>
    <tbody>
      ${months.map((m) => {
        const ratioPct = totalEarned > 0 ? (m.earned / totalEarned) * 100 : 0;
        const barPct = (m.earned / maxEarned) * 100;
        return `<tr>
          <td>${m.month}</td>
          <td class="num">${yuan(m.earned)}</td>
          <td class="bar-cell"><div class="bar" style="width:${barPct.toFixed(1)}%"></div><span style="color:#94a3b8;font-size:11px;margin-left:6px">${ratioPct.toFixed(1)}%</span></td>
        </tr>`;
      }).join("")}
      <tr><td><strong>全年合计</strong></td><td class="num"><strong>${yuan(totalEarned)}</strong></td><td></td></tr>
    </tbody>
  </table>

  <h2>校区年度 Top 10</h2>
  <table>
    <thead><tr><th>校区</th><th>已对账营收</th><th>成单</th><th>在途</th><th>在读</th><th>课消</th><th>续费率</th></tr></thead>
    <tbody>
      ${matrixTop10.map((r) => `<tr>
        <td>${escapeHtml(r.campusName)}</td>
        <td class="num">${yuan(r.reconciledRevenue)}</td>
        <td class="num">${r.reconciledCount}</td>
        <td class="num">${yuan(r.inFlightAmount)}</td>
        <td class="num">${r.activeStudentCount}</td>
        <td class="num">${r.monthPeriodsConsumed}</td>
        <td class="num">${r.renewOrderRate.toFixed(1)}%</td>
      </tr>`).join("")}
    </tbody>
  </table>

  <h2>销售年度 Top 10</h2>
  <table>
    <thead><tr><th>销售</th><th>招新单</th><th>招新金额</th><th>续费单</th><th>续费金额</th><th>总金额</th><th>客单价</th></tr></thead>
    <tbody>
      ${leaderboardTop10.map((r) => `<tr>
        <td>${escapeHtml(r.sellerName)}</td>
        <td class="num">${r.newCount}</td>
        <td class="num">${yuan(r.newAmount)}</td>
        <td class="num">${r.renewCount}</td>
        <td class="num">${yuan(r.renewAmount)}</td>
        <td class="num">${yuan(r.totalAmount)}</td>
        <td class="num">${yuan(r.arpu)}</td>
      </tr>`).join("")}
    </tbody>
  </table>

  <h2>对账异常告警（全年累计）</h2>
  <table>
    <thead><tr><th>类型</th><th>笔数</th><th>金额</th><th>说明</th></tr></thead>
    <tbody>
      <tr><td>对账异常</td><td class="num ${anomalies.anomalyPaymentCount > 0 ? "alert" : ""}">${anomalies.anomalyPaymentCount}</td><td class="num">${yuan(anomalies.anomalyPaymentAmount)}</td><td>Payment.reviewStatus=3 待财务排查</td></tr>
      <tr><td>金额不符退款</td><td class="num ${anomalies.mismatchRefundCount > 0 ? "alert" : ""}">${anomalies.mismatchRefundCount}</td><td class="num">${yuan(anomalies.mismatchRefundAmount)}</td><td>Refund.refundType=6 已退款</td></tr>
      <tr><td>丢账关单</td><td class="num ${anomalies.lostOrderCount > 0 ? "alert" : ""}">${anomalies.lostOrderCount}</td><td class="num">${yuan(anomalies.lostOrderAmount)}</td><td>operational_void 主动注销</td></tr>
    </tbody>
  </table>

  <div class="footer">由 EMS 报表系统自动生成 · 仅供管理层内部参考</div>
</body>
</html>`;

  return renderPdf(html);
}
