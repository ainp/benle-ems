/**
 * 财务报表层 barrel（项目惯例：xxx.service.ts 集中 re-export，参考 finance.service.ts）。
 * W2.1-W2.4 拆分到 4 个子模块，便于按报表独立维护。
 */

export * from "./report-finance-revenue.service";
export * from "./report-finance-in-flight.service";
export * from "./report-finance-payments.service";
