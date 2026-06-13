"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn, SELECTED_ITEM_CLASS } from "@/lib/utils";

interface ClassItem {
  normalizedGrade: number | null;
  normalizedClassNo: number | null;
  label: string;
  studentCount: number;
}

interface ClassListProps {
  schoolDictId: string | null;
  selectedGrade: number | null;
  selectedClassNo: number | null;
  onSelect: (grade: number | null, classNo: number | null) => void;
}

export function ClassList({ schoolDictId, selectedGrade, selectedClassNo, onSelect }: ClassListProps) {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!schoolDictId) {
      setClasses([]);
      return;
    }
    setLoading(true);
    fetch(`/api/admin/schoolin/classes?schoolDictId=${schoolDictId}`)
      .then((r) => r.json())
      .then((j) => j.success && setClasses(j.data))
      .finally(() => setLoading(false));
  }, [schoolDictId]);

  if (!schoolDictId) {
    return (
      <div className="flex h-full w-72 items-center justify-center border-r bg-muted/30 p-4 text-center text-sm text-muted-foreground">
        请先在左侧选择一所学校
      </div>
    );
  }

  return (
    <div className="flex h-full w-72 flex-col border-r bg-card">
      <div className="border-b p-3">
        <h3 className="text-sm font-semibold">班级列表</h3>
        <p className="mt-0.5 text-[10px] text-muted-foreground">已识别的班级会自动聚合显示</p>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        {loading && <div className="p-4 text-center text-xs text-muted-foreground">加载中...</div>}
        {!loading && classes.length === 0 && (
          <div className="p-4 text-center text-xs text-muted-foreground">该校尚无学生数据</div>
        )}
        {classes.map((c) => {
          const selected =
            selectedGrade === c.normalizedGrade && selectedClassNo === c.normalizedClassNo;
          const isUnrecognized = c.normalizedGrade === null || c.normalizedClassNo === null;
          return (
            <button
              key={`${c.normalizedGrade}-${c.normalizedClassNo}`}
              type="button"
              onClick={() => onSelect(c.normalizedGrade, c.normalizedClassNo)}
              className={cn(
                "relative block w-full rounded-md px-2 py-2 text-left text-sm transition-colors",
                selected ? SELECTED_ITEM_CLASS : "hover:bg-accent/50",
                isUnrecognized && !selected && "text-muted-foreground",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{c.label}</span>
                <Badge
                  variant={isUnrecognized ? "outline" : selected ? "default" : "secondary"}
                  className="shrink-0 text-[10px]"
                >
                  {c.studentCount}
                </Badge>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
