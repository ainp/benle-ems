"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import {
  ReportDataTable, DateRangePicker, ExportMenu,
} from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import { downloadFromUrl } from "@/lib/export-download";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface Row {
  teacherId: string;
  teacherName: string;
  scheduleCount: number;
  totalDeduct: number;
  attendanceCount: number;
  presentCount: number;
  pendingHomework: number;
  uniqueStudentCount: number;
}

export default function TeacherEfficiencyPage() {
  const { campusId } = useCampusStore();
  const [picker, setPicker] = useState<{ preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }>(() => ({
    preset: "thisMonth",
    range: presetToRange("thisMonth"),
    compare: "none",
  }));
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);

  const query = useMemo(() => {
    if (!picker.range) return null;
    const { from, to } = serializeRange(picker.range);
    const p = new URLSearchParams({ from, to });
    if (campusId) p.set("campusId", campusId);
    return p.toString();
  }, [picker.range, campusId]);

  const load = useCallback(async () => {
    if (!query) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/teaching/efficiency?${query}`);
      const json = await r.json();
      if (json.success) setRows(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  const handleExport = useCallback(async () => {
    if (!query) return;
    await downloadFromUrl(`/api/reports/teaching/efficiency/export?${query}`, "teacher-efficiency.xlsx");
  }, [query]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">教师人效</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            教师 × 排课 / 课时 / 点名 / 覆盖学生 / 待批作业；行级过滤 schedule.teacherId
          </p>
        </div>
        <div className="flex items-center gap-2">
          <DateRangePicker value={picker} onChange={setPicker} />
          <ExportMenu onExport={handleExport} formats={["xlsx"]} />
        </div>
      </div>

      <ReportDataTable<Row>
        rows={rows}
        columns={[
          { key: "teacherName", label: "教师" },
          { key: "scheduleCount", label: "排课数", className: "text-right tabular-nums" },
          { key: "totalDeduct", label: "上课课时", className: "text-right tabular-nums" },
          { key: "attendanceCount", label: "已点名人次", className: "text-right tabular-nums" },
          {
            key: "presentCount", label: "到课率", className: "text-right tabular-nums",
            render: (r) => r.attendanceCount > 0 ? `${((r.presentCount / r.attendanceCount) * 100).toFixed(1)}%` : "—",
          },
          { key: "uniqueStudentCount", label: "覆盖学生", className: "text-right tabular-nums" },
          { key: "pendingHomework", label: "待批作业", className: "text-right tabular-nums" },
        ]}
        loading={loading}
        emptyText="该时段无教师排课"
      />
    </div>
  );
}
