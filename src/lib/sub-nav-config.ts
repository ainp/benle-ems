/**
 * 报表模块 sub-nav 配置（单一来源）
 *
 * 同时被 layout.tsx 顶部 sub-nav 与 use-tab-store.ts 浏览器 tab 标题映射消费。
 * 未来新增 sub-tab 时只改这一处，避免标题/路径漂移。
 */

export interface SubNavItem {
  path: string;
  label: string;
}

export const EXEC_REPORT_TABS: SubNavItem[] = [
  { path: "/reports/exec", label: "公司大盘" },
  { path: "/reports/exec/campus-matrix", label: "校区对比" },
  { path: "/reports/exec/revenue-timeline", label: "收入时间线" },
  { path: "/reports/exec/anomalies", label: "对账异常" },
  { path: "/reports/exec/balance-sheet", label: "资产负债" },
];

export const SALES_REPORT_TABS: SubNavItem[] = [
  { path: "/reports/sales", label: "我的工作台" },
  { path: "/reports/sales/funnel", label: "线索漏斗" },
  { path: "/reports/sales/leaderboard", label: "业绩榜" },
  { path: "/reports/sales/renew", label: "续费率" },
  { path: "/reports/sales/visit-conversion", label: "到访转化" },
];

export const TEACHING_REPORT_TABS: SubNavItem[] = [
  { path: "/reports/teaching", label: "我的班级" },
  { path: "/reports/teaching/attendance", label: "出勤热力" },
  { path: "/reports/teaching/efficiency", label: "教师人效" },
];

export const FINANCE_REPORT_TABS: SubNavItem[] = [
  { path: "/reports/finance", label: "营收日报" },
  { path: "/reports/finance/in-flight", label: "在途资金" },
  { path: "/reports/finance/monthly", label: "月度对账" },
  { path: "/reports/finance/refund", label: "退款分析" },
];

export const ALL_REPORT_SUB_NAV_TABS: SubNavItem[] = [
  ...EXEC_REPORT_TABS,
  ...SALES_REPORT_TABS,
  ...TEACHING_REPORT_TABS,
  ...FINANCE_REPORT_TABS,
];
