/**
 * 报表共享组件的 Props 类型定义。
 * 与 plan_reports.md §7 对齐，禁止在组件文件里散写各自的接口。
 */

import type * as React from "react";
import type { LucideIcon } from "lucide-react";

export interface StatCardProps {
  label: string;
  value: number | string;
  unit?: string;
  hint?: string;
  trend?: { kind: "up" | "down" | "flat"; pct: number };
  icon?: React.ComponentType<{ className?: string }>;
  loading?: boolean;
  onClick?: () => void;
}

export interface TrendPoint {
  date: string;
  value: number;
  compareValue?: number;
}

export interface TrendChartProps {
  title?: string;
  data: TrendPoint[];
  yLabel?: string;
  compareLabel?: string;
  height?: number;
  loading?: boolean;
}

export interface FunnelStage {
  label: string;
  value: number;
}

export interface FunnelChartProps {
  title?: string;
  data: FunnelStage[];
  showRate?: boolean;
  loading?: boolean;
}

export interface HeatmapCell {
  date: string;
  value: number;
}

export interface HeatmapChartProps {
  title?: string;
  data: HeatmapCell[];
  loading?: boolean;
}

export interface CompareColumn {
  key: string;
  label: string;
  fmt?: (v: number) => string;
}

export interface CompareRow {
  name: string;
  metrics: Record<string, number>;
}

export interface CompareTableProps {
  rows: CompareRow[];
  columns: CompareColumn[];
  loading?: boolean;
}

export interface ReportTableColumn<T> {
  key: keyof T & string;
  label: string;
  render?: (row: T) => React.ReactNode;
  className?: string;
}

export interface ReportTableProps<T> {
  rows: T[];
  columns: ReportTableColumn<T>[];
  loading?: boolean;
  emptyText?: string;
  /** 空态图标（不传则仅文案，布局一致）。 */
  emptyIcon?: LucideIcon;
}

export type ExportFormat = "csv" | "xlsx" | "pdf";

export interface ExportMenuProps {
  onExport: (fmt: ExportFormat) => void | Promise<void>;
  formats?: ExportFormat[];
  disabled?: boolean;
}

export type SubscribeCadence = "daily" | "weekly" | "monthly";
export type SubscribeChannel = "email" | "wechat";

export interface Subscription {
  cadence: SubscribeCadence;
  channels: SubscribeChannel[];
  enabled: boolean;
}

export interface SubscribeMenuProps {
  reportKey: string;
  currentSubscription?: Subscription;
  onSubmit: (next: Subscription) => Promise<void>;
  disabled?: boolean;
}
