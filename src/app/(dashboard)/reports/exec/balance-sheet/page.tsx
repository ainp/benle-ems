"use client";

import { useEffect, useState, useCallback } from "react";
import { ReportDataTable, ExportMenu } from "@/components/reports";
import { downloadFromUrl } from "@/lib/export-download";

interface Row {
  campusId: string;
  campusName: string;
  activeStudentCount: number;
  deferredRevenue: number;
  earnedRevenue: number;
  refundedAmount: number;
  arpu: number;
}

import { formatYuan } from "@/lib/format-money";

const yuan = (cents: number) => formatYuan(cents, { digits: 0 });

export default function BalanceSheetPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/reports/exec/balance-sheet");
      const json = await r.json();
      if (json.success) setRows(json.data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleExport = useCallback(async () => {
    await downloadFromUrl("/api/reports/exec/balance-sheet/export", "balance-sheet.xlsx");
  }, []);

  const totals = rows.reduce(
    (acc, r) => ({
      activeStudentCount: acc.activeStudentCount + r.activeStudentCount,
      deferredRevenue: acc.deferredRevenue + r.deferredRevenue,
      earnedRevenue: acc.earnedRevenue + r.earnedRevenue,
      refundedAmount: acc.refundedAmount + r.refundedAmount,
    }),
    { activeStudentCount: 0, deferredRevenue: 0, earnedRevenue: 0, refundedAmount: 0 },
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">学员资产负债表</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            累计至今的校区汇总：预收余额（负债）+ 累计真实收入（资产）+ ARPU
          </p>
        </div>
        <ExportMenu onExport={handleExport} formats={["xlsx"]} />
      </div>

      <ReportDataTable<Row>
        rows={rows}
        columns={[
          { key: "campusName", label: "校区" },
          { key: "activeStudentCount", label: "在读学生", className: "text-right tabular-nums" },
          { key: "deferredRevenue", label: "预收余额（负债）", className: "text-right tabular-nums", render: (r) => yuan(r.deferredRevenue) },
          { key: "earnedRevenue", label: "累计真实收入", className: "text-right tabular-nums", render: (r) => yuan(r.earnedRevenue) },
          { key: "refundedAmount", label: "累计退费", className: "text-right tabular-nums", render: (r) => yuan(r.refundedAmount) },
          { key: "arpu", label: "ARPU", className: "text-right tabular-nums", render: (r) => yuan(r.arpu) },
        ]}
        loading={loading}
        emptyText="暂无数据"
      />

      {rows.length > 0 && (
        <div className="rounded-md border bg-muted/40 px-4 py-3 text-sm flex flex-wrap gap-x-8 gap-y-1">
          <span><span className="text-muted-foreground">全公司在读：</span><span className="font-semibold tabular-nums">{totals.activeStudentCount}</span></span>
          <span><span className="text-muted-foreground">总预收余额：</span><span className="font-semibold tabular-nums">{yuan(totals.deferredRevenue)}</span></span>
          <span><span className="text-muted-foreground">总累计真实收入：</span><span className="font-semibold tabular-nums">{yuan(totals.earnedRevenue)}</span></span>
          <span><span className="text-muted-foreground">总累计退费：</span><span className="font-semibold tabular-nums">{yuan(totals.refundedAmount)}</span></span>
        </div>
      )}
    </div>
  );
}
