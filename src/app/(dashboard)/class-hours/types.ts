// 课时管理模块的类型定义

export interface ClassHourRow {
  id: string;
  period: number;
  periodRemains: number;
  tuition: number;
  tuitionRemains: number;
  unitPrice: number;
  periodType: number;
  seasonTag: string | null;
  deprecated: boolean;
  createdAt: string;
  student: { id: string; name: string };
  campus: { id: string; name: string };
  course: { id: string; name: string } | null;
  rootCategory: { id: string; name: string } | null;
  order: { id: string; no: string } | null;
}

export interface LedgerEntry {
  id: string;
  entryType: string;
  delta: number;
  balanceAfter: number;
  sourceType: string;
  sourceId: string;
  description: string | null;
  operatorId: string | null;
  createdAt: string;
}

// 变更日志条目类型映射（统一语义色板：info=购课 success=增/入 danger=减/出/退 warning=矫正 中性=正常考勤消耗）
export const ENTRY_TYPE_MAP: Record<string, { label: string; color: string }> = {
  PURCHASE: { label: "购课", color: "text-info-foreground" },
  ATTENDANCE: { label: "考勤", color: "text-foreground" },
  ADJUST_ADD: { label: "调增", color: "text-success-foreground" },
  ADJUST_DEDUCT: { label: "调减", color: "text-destructive" },
  TRANSFER_OUT: { label: "转出", color: "text-destructive" },
  TRANSFER_IN: { label: "转入", color: "text-success-foreground" },
  REFUND: { label: "退课", color: "text-destructive" },
  CORRECTION: { label: "矫正", color: "text-warning-foreground" },
};
