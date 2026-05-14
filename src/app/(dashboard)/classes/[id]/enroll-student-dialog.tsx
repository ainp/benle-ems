"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Check, Search, X, Loader2, ChevronRight, ChevronDown } from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { formatSeasonBadge } from "@/lib/course-mode";

interface PeriodInfo {
  id: string;
  courseName: string | null;
  season: string | null;
  seasonYear: number | null;
  periodHours: number;
  consumedHours: number;
  refundedAt: string | null;
  classId: string | null;
  isMatch: boolean;
}

interface StudentOption {
  id: string;
  name: string;
  mobile: string | null;
  remainHours: number;
  periods: PeriodInfo[];
  hasMatch: boolean;
}

interface EnrollStudentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
  campusId: string;
  existingStudentIds: string[];
  maxStudent: number;
  enrolledCount: number;
  deduct: number;
  courseId: string;
  season: string | null;
  seasonYear: number | null;
  onSuccess: () => void;
}

export function EnrollStudentDialog({
  open, onOpenChange, classId, campusId, existingStudentIds, maxStudent, enrolledCount, deduct, courseId, season, seasonYear, onSuccess,
}: EnrollStudentDialogProps) {
  const [keyword, setKeyword] = useState("");
  const [allStudents, setAllStudents] = useState<StudentOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<StudentOption[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null);

  const isSeasonal = !!season && seasonYear != null;

  // 加载学生列表（无关键词时加载全部，有关键词时搜索）
  const fetchStudents = useCallback(async (q?: string) => {
    if (!campusId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ simple: "true", campusId });
      if (courseId) params.set("courseId", courseId);
      if (season) params.set("season", season);
      if (seasonYear != null) params.set("seasonYear", String(seasonYear));
      if (q?.trim()) params.set("keyword", q);
      const res = await fetch(`/api/students?${params}`);
      const j = await res.json();
      if (j.success) setAllStudents(j.data || []);
    } finally {
      setLoading(false);
    }
  }, [campusId, courseId, season, seasonYear]);

  // 弹窗打开时加载该校区的全部学生
  useEffect(() => {
    if (open && campusId) {
      fetchStudents();
    }
  }, [open, campusId, fetchStudents]);

  function handleKeywordChange(val: string) {
    setKeyword(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      fetchStudents(val);
    }, 300);
  }

  // 已报名 + 已选中的 ID 集合
  const selectedIds = new Set(selected.map((s) => s.id));
  const existingSet = new Set(existingStudentIds);

  // 剩余可选名额
  const remaining = maxStudent > 0 ? maxStudent - enrolledCount - selected.length : Infinity;

  function toggleStudent(s: StudentOption) {
    if (selectedIds.has(s.id)) {
      setSelected((prev) => prev.filter((x) => x.id !== s.id));
    } else {
      if (remaining <= 0) {
        toast.error(`班级最大人数 ${maxStudent} 人，已满员`);
        return;
      }
      if (deduct > 0 && s.remainHours < deduct) {
        toast.error(`${s.name} 剩余课时 ${s.remainHours} 节，不足扣课时 ${deduct} 节`);
        return;
      }
      setSelected((prev) => [...prev, s]);
    }
  }

  function toggleExpand(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function removeStudent(id: string) {
    setSelected((prev) => prev.filter((s) => s.id !== id));
  }

  async function handleSubmit() {
    if (selected.length === 0) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/classes/${classId}/students`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentIds: selected.map((s) => s.id) }),
      });
      const j = await res.json();
      if (j.success) {
        const enrolled: number = j.data?.enrolled ?? 0;
        const skippedDetail: { studentId: string; reason: string }[] = j.data?.skippedDetail ?? [];
        const nameById = new Map(selected.map((s) => [s.id, s.name]));
        if (skippedDetail.length > 0) {
          const lines = skippedDetail
            .slice(0, 3)
            .map((d) => `${nameById.get(d.studentId) ?? d.studentId}：${d.reason}`);
          const more = skippedDetail.length > 3 ? `等 ${skippedDetail.length} 人` : "";
          toast.warning(
            `已加入 ${enrolled} 人；${skippedDetail.length} 人未入班${more}\n${lines.join("\n")}`,
            { duration: 8000 },
          );
        } else if (enrolled > 0) {
          toast.success(`已加入 ${enrolled} 人`);
        }
        onSuccess();
        onOpenChange(false);
        setSelected([]);
        setKeyword("");
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleOpenChange(v: boolean) {
    if (!v) {
      setSelected([]);
      setKeyword("");
      setAllStudents([]);
      setExpanded(new Set());
    }
    onOpenChange(v);
  }

  // 过滤掉已报名的学生
  const visibleStudents = allStudents.filter((s) => !existingSet.has(s.id));

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>添加学生到班级</DialogTitle>
          <p className="text-xs text-muted-foreground">
            {maxStudent > 0 && `班级上限 ${maxStudent} 人，已报名 ${enrolledCount} 人，还可添加 ${Math.max(0, maxStudent - enrolledCount)} 人`}
            {isSeasonal && (
              <span className="ml-2 inline-flex items-center gap-1">
                <span>·</span>
                <Badge variant="outline" className="text-[10px] px-1.5">仅显示有 {formatSeasonBadge(season, seasonYear)} 可用期的学生</Badge>
              </span>
            )}
          </p>
        </DialogHeader>

        {/* 搜索框 */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="搜索学生姓名或手机号..."
            value={keyword}
            onChange={(e) => handleKeywordChange(e.target.value)}
            className="pl-9"
          />
        </div>

        {/* 学生列表（可点选 + 可展开期级明细） */}
        <div className="max-h-[55vh] overflow-y-auto border rounded-md">
          {loading && (
            <div className="flex items-center justify-center py-4 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />加载中...
            </div>
          )}
          {!loading && visibleStudents.length === 0 && (
            <p className="text-center text-sm text-muted-foreground py-4">
              {isSeasonal
                ? `该校区无符合 ${formatSeasonBadge(season, seasonYear)} 条件的学生`
                : (keyword ? "未找到匹配的学生" : "该校区暂无可添加的学生")}
            </p>
          )}
          {!loading && visibleStudents.map((s) => {
            const isSelected = selectedIds.has(s.id);
            const insufficient = deduct > 0 && s.remainHours < deduct;
            const isExpanded = expanded.has(s.id);
            const hasPeriods = s.periods.length > 0;
            return (
              <div key={s.id} className="border-b last:border-b-0">
                {/* 学生主行 */}
                <div
                  className={`flex items-center gap-2 px-2 py-2 hover:bg-muted ${isSelected ? "bg-primary/5" : ""} ${insufficient ? "opacity-60" : ""}`}
                >
                  {/* 展开按钮（独立点击区，不触发勾选） */}
                  <button
                    type="button"
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-muted-foreground/10 ${hasPeriods ? "" : "invisible"}`}
                    onClick={(e) => toggleExpand(s.id, e)}
                    aria-label={isExpanded ? "收起" : "展开"}
                  >
                    {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  </button>

                  {/* 勾选 + 学生信息（点击切换） */}
                  <div className="flex-1 flex items-center gap-3 cursor-pointer min-w-0" onClick={() => toggleStudent(s)}>
                    <div className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${isSelected ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/30"}`}>
                      {isSelected && <Check className="h-3 w-3" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-medium">{s.name}</span>
                      {s.mobile && <span className="ml-2 text-xs text-muted-foreground">{s.mobile}</span>}
                    </div>
                    <span className={`text-xs shrink-0 ${insufficient ? "text-destructive font-medium" : "text-muted-foreground"}`}>
                      {s.remainHours}课时
                    </span>
                  </div>
                </div>

                {/* 展开的期级明细 */}
                {isExpanded && hasPeriods && (
                  <div className="bg-muted/40 px-9 py-2 space-y-1">
                    {s.periods.map((p) => {
                      const remain = p.periodHours - p.consumedHours;
                      const refunded = p.refundedAt != null;
                      const usedClass = p.classId != null;
                      return (
                        <div
                          key={p.id}
                          className={`flex items-center gap-2 text-xs py-1 px-2 rounded ${
                            p.isMatch
                              ? "bg-emerald-50 border border-emerald-200 text-emerald-900"
                              : "text-muted-foreground"
                          }`}
                        >
                          <span className="font-medium">{p.courseName ?? "-"}</span>
                          {p.season && p.seasonYear != null ? (
                            <Badge
                              variant="outline"
                              className={`text-[10px] px-1.5 ${p.isMatch ? "border-emerald-400 text-emerald-700 bg-white" : ""}`}
                            >
                              {formatSeasonBadge(p.season, p.seasonYear)}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] px-1.5">不分季</Badge>
                          )}
                          <span className="ml-auto tabular-nums">
                            {remain}/{p.periodHours} 节
                          </span>
                          {p.isMatch && (
                            <Badge className="text-[10px] px-1.5 bg-emerald-600 hover:bg-emerald-600">匹配</Badge>
                          )}
                          {refunded && (
                            <Badge variant="secondary" className="text-[10px] px-1.5">已退</Badge>
                          )}
                          {!refunded && usedClass && !p.isMatch && (
                            <Badge variant="secondary" className="text-[10px] px-1.5">已分班</Badge>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 已选学生 */}
        {selected.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">已选择 {selected.length} 名学生：</p>
            <div className="flex flex-wrap gap-2">
              {selected.map((s) => (
                <Badge key={s.id} variant="secondary" className="gap-1">
                  {s.name}
                  <X className="h-3 w-3 cursor-pointer" onClick={() => removeStudent(s.id)} />
                </Badge>
              ))}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={selected.length === 0 || submitting}>
            {submitting ? "添加中..." : `确认添加 (${selected.length})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
