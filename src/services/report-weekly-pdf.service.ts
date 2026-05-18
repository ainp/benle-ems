/**
 * W6 PDF 经营周报。
 *
 * HTML 自给自足：内联 CSS、不依赖外部资源（Puppeteer setContent 后渲染 → 一份独立 PDF）。
 * 数据源全部委托现有 service：
 *   - report-exec.getExecDashboard / getCampusMatrix / getReconcileAnomalies
 *   - report-sales.getSalesLeaderboard
 */

import { renderPdf } from "./pdf-render.service";
import { getExecDashboard, getCampusMatrix, getReconcileAnomalies } from "./report-exec.service";
import { getSalesLeaderboard } from "./report-sales.service";
import type { DateRange } from "@/lib/date-range";

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`;
const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface WeeklyPdfOptions {
  range: DateRange;
  campusId?: string;
}

export async function buildWeeklyPdf(opts: WeeklyPdfOptions): Promise<Buffer> {
  const [dashboard, matrix, leaderboard, anomalies] = await Promise.all([
    getExecDashboard(opts),
    getCampusMatrix(opts.range),
    getSalesLeaderboard(opts.range, opts.campusId),
    getReconcileAnomalies(opts),
  ]);

  const top5 = leaderboard.slice(0, 5);
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>EMS 经营周报 ${ymd(opts.range.from)} ~ ${ymd(opts.range.to)}</title>
<style>
  body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; padding: 32px 36px; color: #0f172a; }
  h1 { margin: 0 0 4px 0; font-size: 26px; color: #1d4ed8; }
  .meta { color: #64748b; font-size: 12px; margin-bottom: 18px; }
  h2 { font-size: 16px; margin: 22px 0 10px 0; border-left: 3px solid #1d4ed8; padding-left: 8px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; }
  .kpi .lbl { color: #64748b; font-size: 11px; }
  .kpi .val { font-size: 22px; font-weight: 600; margin-top: 2px; }
  .kpi .hint { color: #94a3b8; font-size: 11px; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
  th, td { border: 1px solid #e2e8f0; padding: 5px 8px; }
  th { background: #f1f5f9; text-align: left; font-weight: 600; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .alert { color: #dc2626; font-weight: 600; }
  .footer { color: #94a3b8; font-size: 10px; margin-top: 24px; text-align: center; }
</style>
</head>
<body>
  <h1>本乐戏剧教育 · 经营周报</h1>
  <div class="meta">
    统计周期：${ymd(opts.range.from)} ~ ${ymd(opts.range.to)}　|　校区：${opts.campusId ? escapeHtml(opts.campusId) : "全部"}　|　生成时间：${new Date().toLocaleString("zh-CN")}
  </div>

  <h2>核心 KPI</h2>
  <div class="kpi-grid">
    <div class="kpi"><div class="lbl">已对账营收</div><div class="val">${yuan(dashboard.reconciledRevenue)}</div><div class="hint">${dashboard.reconciledCount} 单</div></div>
    <div class="kpi"><div class="lbl">在途资金</div><div class="val">${yuan(dashboard.inFlightAmount)}</div><div class="hint">${dashboard.inFlightCount} 单</div></div>
    <div class="kpi"><div class="lbl">在读学生</div><div class="val">${dashboard.activeStudentCount}</div><div class="hint">ClassStudent status=1</div></div>
    <div class="kpi"><div class="lbl">本期课消</div><div class="val">${dashboard.monthPeriodsConsumed}</div><div class="hint">课时</div></div>
    <div class="kpi"><div class="lbl">续费率</div><div class="val">${dashboard.renewOrderRate.toFixed(1)}%</div><div class="hint">订单维度</div></div>
    <div class="kpi"><div class="lbl">新增订单</div><div class="val">${dashboard.reconciledCount + dashboard.inFlightCount}</div><div class="hint">已对账+在途</div></div>
  </div>

  <h2>校区对比 Top 10</h2>
  <table>
    <thead><tr><th>校区</th><th>已对账营收</th><th>成单</th><th>在途</th><th>在读</th><th>课消</th><th>续费率</th></tr></thead>
    <tbody>
      ${matrix.slice(0, 10).map((r) => `<tr>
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

  <h2>销售业绩榜 Top 5</h2>
  <table>
    <thead><tr><th>销售</th><th>招新单</th><th>招新金额</th><th>续费单</th><th>续费金额</th><th>总金额</th><th>客单价</th></tr></thead>
    <tbody>
      ${top5.map((r) => `<tr>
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

  <h2>对账异常告警</h2>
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
