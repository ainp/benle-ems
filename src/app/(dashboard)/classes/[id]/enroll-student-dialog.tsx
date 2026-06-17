"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Check, Search, X, Loader2, ChevronRight, ChevronDown, Users, SearchX } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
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

function PeriodStatusBadges({ p }: { p: PeriodInfo }) {
  const refunded = p.refundedAt != null;
  const usedClass = p.classId != null;
  return (
    <>
      {p.isMatch && <Badge className="text-[10px] px-1.5 bg-emerald-600 hover:bg-emerald-600">匹配</Badge>}
      {refunded && <Badge variant="secondary" className="text-[10px] px-1.5">已退</Badge>}
      {!refunded && usedClass && !p.isMatch && <Badge variant="secondary" className="text-[10px] px-1.5">已分班</Badge>}
    </>
  );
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
  courseName: string;
  season: string | null;
  seasonYear: number | null;
  // 现行体系班级（双账户）：绑品类 + 账户类型，按账户余额筛选学生
  categoryId?: string | null;
  accountType?: string | null;
  accountLabel?: string | null;
  onSuccess: () => void;
}

export function EnrollStudentDialog({
  open, onOpenChange, classId, campusId, existingStudentIds, maxStudent, enrolledCount, deduct, courseId, courseName, season, seasonYear, categoryId, accountType, accountLabel, onSuccess,
}: EnrollStudentDialogProps) {
  const [keyword, setKeyword] = useState("");
  const [allStudents, setAllStudents] = useState<StudentOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<StudentOption[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandedRolling, setExpandedRolling] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null);

  // 现行体系账户分支：绑品类 + 账户类型（正规课/假期课），按账户余额筛选
  const isAccountClass = !!accountType && !!categoryId;
  const isSeasonal = !isAccountClass && !!season && seasonYear != null;
  const isFiltered = !!courseId || isAccountClass;

  // 加载学生列表（无关键词时加载全部，有关键词时搜索）
  const fetchStudents = useCallback(async (q?: string) => {
    if (!campusId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ simple: "true", campusId });
      if (accountType && categoryId) {
        // 现行体系：账户键 = categoryId + accountType
        params.set("categoryId", categoryId);
        params.set("accountType", accountType);
      } else {
        // 历史课程：courseId + 季节学年
        if (courseId) params.set("courseId", courseId);
        if (season) params.set("season", season);
        if (seasonYear != null) params.set("seasonYear", String(seasonYear));
      }
      if (deduct > 0) params.set("deduct", String(deduct));
      if (q?.trim()) params.set("keyword", q);
      const res = await fetch(`/api/students?${params}`);
      const j = await res.json();
      if (j.success) setAllStudents(j.data || []);
    } finally {
      setLoading(false);
    }
  }, [campusId, courseId, season, seasonYear, deduct, categoryId, accountType]);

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

  function makeToggle(setFn: React.Dispatch<React.SetStateAction<Set<string>>>) {
    return (id: string, e: React.MouseEvent) => {
      e.stopPropagation();
      setFn((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
      });
    };
  }
  const toggleExpand = makeToggle(setExpanded);
  const toggleRollingExpand = makeToggle(setExpandedRolling);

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
      setExpandedRolling(new Set());
    }
    onOpenChange(v);
  }

  /**
   * rolling 期（season=null）按 courseName 聚合为一行；seasonal 期保留单独一行
   * 同一学生多笔 rolling 订单（如 40 课时 + 1 课时）合并显示为「课程名 41/41 节」
   */
  function groupPeriods(periods: PeriodInfo[]) {
    const rollingByKey = new Map<string, PeriodInfo[]>();
    const seasonals: PeriodInfo[] = [];
    for (const p of periods) {
      if (p.season == null && p.seasonYear == null) {
        const key = p.courseName ?? "-";
        if (!rollingByKey.has(key)) rollingByKey.set(key, []);
        rollingByKey.get(key)!.push(p);
      } else {
        seasonals.push(p);
      }
    }
    const groups = Array.from(rollingByKey.entries()).map(([courseName, sources]) => {
      let totalHours = 0;
      let totalRemain = 0;
      let isMatch = false;
      for (const p of sources) {
        totalHours += p.periodHours;
        totalRemain += p.periodHours - p.consumedHours;
        if (p.isMatch) isMatch = true;
      }
      return { kind: "rolling" as const, key: `roll:${courseName}`, courseName, totalHours, totalRemain, isMatch, sources };
    });
    const singles = seasonals.map((p) => ({ kind: "seasonal" as const, key: p.id, period: p }));
    return [...groups, ...singles];
  }

  // 过滤掉已报名的学生
  const visibleStudents = allStudents.filter((s) => !existingSet.has(s.id));

  const courseLabel = courseName ? `「${courseName}」` : "";
  const seasonLabel = isSeasonal ? ` ${formatSeasonBadge(season, seasonYear)}` : "";
  // 筛选提示文案：现行体系=账户余额口径，历史=可用期口径
  const filterTip = isAccountClass
    ? `仅显示「${accountLabel ?? "本账户"}」余额 ≥ ${deduct} 课时的学生`
    : `仅显示有 ${courseLabel}${seasonLabel} 可用期的学生`;
  const filterEmptyTitle = isAccountClass
    ? `该校区暂无「${accountLabel ?? "本账户"}」余额 ≥ ${deduct} 课时的学生`
    : `该校区暂无有${courseLabel}${seasonLabel}可用期的学生`;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>添加学生到班级</DialogTitle>
          <p className="text-xs text-muted-foreground">
            {maxStudent > 0 && `班级上限 ${maxStudent} 人，已报名 ${enrolledCount} 人，还可添加 ${Math.max(0, maxStudent - enrolledCount)} 人`}
            {isFiltered && (
              <span className="ml-2 inline-flex items-center gap-1">
                <span>·</span>
                <Badge variant="outline" className="text-[10px] px-1.5">
                  {filterTip}
                </Badge>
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
            <EmptyState
              size="sm"
              icon={isFiltered || keyword ? SearchX : Users}
              title={isFiltered
                ? filterEmptyTitle
                : (keyword ? "未找到匹配的学生" : "该校区暂无可添加的学生")}
            />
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

                {/* 展开的期级明细（rolling 同 courseName 多笔订单聚合为单行 + 二级展开看货源） */}
                {isExpanded && hasPeriods && (
                  <div className="bg-muted/40 px-9 py-2 space-y-1">
                    {groupPeriods(s.periods).map((row) => {
                      if (row.kind === "seasonal") {
                        const p = row.period;
                        return (
                          <div
                            key={row.key}
                            className={`flex items-center gap-2 text-xs py-1 px-2 rounded ${
                              p.isMatch ? "bg-emerald-50 border border-emerald-200 text-emerald-900" : "text-muted-foreground"
                            }`}
                          >
                            <span className="font-medium">{p.courseName ?? "-"}</span>
                            <Badge
                              variant="outline"
                              className={`text-[10px] px-1.5 ${p.isMatch ? "border-emerald-400 text-emerald-700 bg-white" : ""}`}
                            >
                              {formatSeasonBadge(p.season, p.seasonYear)}
                            </Badge>
                            <span className="ml-auto tabular">{p.periodHours - p.consumedHours}/{p.periodHours} 节</span>
                            <PeriodStatusBadges p={p} />
                          </div>
                        );
                      }
                      // rolling 聚合行
                      const rowKey = `${s.id}|${row.key}`;
                      const isRollingExpanded = expandedRolling.has(rowKey);
                      const multi = row.sources.length > 1;
                      return (
                        <div key={row.key}>
                          <div
                            className={`flex items-center gap-2 text-xs py-1 px-2 rounded ${
                              row.isMatch ? "bg-emerald-50 border border-emerald-200 text-emerald-900" : "text-muted-foreground"
                            } ${multi ? "cursor-pointer hover:brightness-95" : ""}`}
                            onClick={multi ? (e) => toggleRollingExpand(rowKey, e) : undefined}
                          >
                            {multi ? (
                              isRollingExpanded ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />
                            ) : (
                              <span className="w-3 shrink-0" />
                            )}
                            <span className="font-medium">{row.courseName}</span>
                            <Badge variant="outline" className={`text-[10px] px-1.5 ${row.isMatch ? "border-emerald-400 text-emerald-700 bg-white" : ""}`}>不分季</Badge>
                            {multi && (
                              <Badge variant="secondary" className="text-[10px] px-1.5">{row.sources.length} 笔订单</Badge>
                            )}
                            <span className="ml-auto tabular">{row.totalRemain}/{row.totalHours} 节</span>
                            {row.isMatch && <Badge className="text-[10px] px-1.5 bg-emerald-600 hover:bg-emerald-600">匹配</Badge>}
                          </div>
                          {multi && isRollingExpanded && (
                            <div className="mt-1 ml-3 pl-3 border-l border-emerald-200 space-y-1">
                              {row.sources.map((p) => (
                                <div key={p.id} className="flex items-center gap-2 text-[11px] text-muted-foreground py-0.5 px-2">
                                  <span className="font-mono opacity-60">#{p.id.slice(-6)}</span>
                                  <span className="ml-auto tabular">{p.periodHours - p.consumedHours}/{p.periodHours} 节</span>
                                  <PeriodStatusBadges p={p} />
                                </div>
                              ))}
                            </div>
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
