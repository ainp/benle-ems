/**
 * PDF 经营月报。
 *
 * 在周报基础上新增「同比/环比对比卡」：本月 vs 上月 vs 去年同月（4 指标）。
 * mom/yoy 走 getExecCompareSnapshot（精简版），避免 getExecDashboard 里 inFlight/activeStudent/trend
 * 等「带 range 无意义」的查询乘 3。
 */

import { renderPdf } from "./pdf-render.service";
import { getExecDashboard, getExecCompareSnapshot, getCampusMatrix, getReconcileAnomalies } from "./report-exec.service";
import { getSalesLeaderboard } from "./report-sales.service";
import { yuan, escapeHtml, ymd, ym } from "./report-pdf-helpers";
import { momOf, yoyOf, type DateRange } from "@/lib/date-range";

/** 涨跌百分比 + 颜色 class（cur - prev）/ prev。prev=0 时返回 "—" */
function deltaPct(cur: number, prev: number): { text: string; cls: string } {
  if (prev === 0) return { text: cur === 0 ? "—" : "新增", cls: cur === 0 ? "" : "up" };
  const pct = ((cur - prev) / prev) * 100;
  const sign = pct >= 0 ? "+" : "";
  return { text: `${sign}${pct.toFixed(1)}%`, cls: pct >= 0 ? "up" : "down" };
}

export interface MonthlyPdfOptions {
  range: DateRange;
  campusId?: string;
}

export async function buildMonthlyPdf(opts: MonthlyPdfOptions): Promise<Buffer> {
  const momRange = momOf(opts.range);
  const yoyRange = yoyOf(opts.range);

  const [dashboard, momSnap, yoySnap, matrix, leaderboard, anomalies] = await Promise.all([
    getExecDashboard(opts),
    getExecCompareSnapshot({ range: momRange, campusId: opts.campusId }),
    getExecCompareSnapshot({ range: yoyRange, campusId: opts.campusId }),
    getCampusMatrix(opts.range),
    getSalesLeaderboard(opts.range, opts.campusId),
    getReconcileAnomalies(opts),
  ]);

  const top10 = leaderboard.slice(0, 10);

  // 对比表只列「带 range 才有意义」的 4 指标。
  // 在读学生 / 在途资金 是当前时点快照，mom/yoy 对比无意义，故不在此表。
  const compareMetrics: Array<{
    label: string;
    fmt: (v: number) => string;
    cur: number;
    mom: number;
    yoy: number;
  }> = [
    { label: "已对账营收", fmt: yuan, cur: dashboard.reconciledRevenue, mom: momSnap.reconciledRevenue, yoy: yoySnap.reconciledRevenue },
    { label: "成单数", fmt: String, cur: dashboard.reconciledCount, mom: momSnap.reconciledCount, yoy: yoySnap.reconciledCount },
    { label: "本期课消", fmt: String, cur: dashboard.monthPeriodsConsumed, mom: momSnap.monthPeriodsConsumed, yoy: yoySnap.monthPeriodsConsumed },
    { label: "续费率", fmt: (v) => `${v.toFixed(1)}%`, cur: dashboard.renewOrderRate, mom: momSnap.renewOrderRate, yoy: yoySnap.renewOrderRate },
  ];
  const rows = compareMetrics.map((m) => ({
    label: m.label,
    cur: m.fmt(m.cur),
    mom: m.fmt(m.mom),
    yoy: m.fmt(m.yoy),
    momDelta: deltaPct(m.cur, m.mom),
    yoyDelta: deltaPct(m.cur, m.yoy),
  }));

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>EMS 经营月报 ${ym(opts.range.from)}</title>
<style>
  body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; padding: 32px 36px; color: #0f172a; }
  h1 { margin: 0 0 4px 0; font-size: 26px; color: #0f766e; }
  .meta { color: #64748b; font-size: 12px; margin-bottom: 18px; }
  h2 { font-size: 16px; margin: 22px 0 10px 0; border-left: 3px solid #0f766e; padding-left: 8px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; }
  .kpi .lbl { color: #64748b; font-size: 11px; }
  .kpi .val { font-size: 22px; font-weight: 600; margin-top: 2px; }
  .kpi .hint { color: #94a3b8; font-size: 11px; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
  th, td { border: 1px solid #e2e8f0; padding: 5px 8px; }
  th { background: #f1f5f9; text-align: left; font-weight: 600; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .up { color: #16a34a; font-weight: 600; }
  .down { color: #dc2626; font-weight: 600; }
  .alert { color: #dc2626; font-weight: 600; }
  .footer { color: #94a3b8; font-size: 10px; margin-top: 24px; text-align: center; }
</style>
</head>
<body>
  <h1>本乐戏剧教育 · 经营月报</h1>
  <div class="meta">
    统计周期：${ymd(opts.range.from)} ~ ${ymd(opts.range.to)}（自然月 ${ym(opts.range.from)}）　|　校区：${opts.campusId ? escapeHtml(opts.campusId) : "全部"}　|　生成时间：${new Date().toLocaleString("zh-CN")}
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

  <h2>同比 / 环比对比（本月 vs 上月 vs 去年同月）</h2>
  <table>
    <thead><tr><th>指标</th><th class="num">本月 ${ym(opts.range.from)}</th><th class="num">上月 ${ym(momRange.from)}</th><th class="num">环比</th><th class="num">去年同月 ${ym(yoyRange.from)}</th><th class="num">同比</th></tr></thead>
    <tbody>
      ${rows.map((r) => `<tr>
        <td>${r.label}</td>
        <td class="num">${r.cur}</td>
        <td class="num">${r.mom}</td>
        <td class="num ${r.momDelta.cls}">${r.momDelta.text}</td>
        <td class="num">${r.yoy}</td>
        <td class="num ${r.yoyDelta.cls}">${r.yoyDelta.text}</td>
      </tr>`).join("")}
    </tbody>
  </table>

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

  <h2>销售业绩榜 Top 10</h2>
  <table>
    <thead><tr><th>销售</th><th>招新单</th><th>招新金额</th><th>续费单</th><th>续费金额</th><th>总金额</th><th>客单价</th></tr></thead>
    <tbody>
      ${top10.map((r) => `<tr>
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
