"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Check, Search, X, Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";

interface StudentOption {
  id: string;
  name: string;
  mobile: string | null;
  remainHours: number;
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
  onSuccess: () => void;
}

export function EnrollStudentDialog({
  open, onOpenChange, classId, campusId, existingStudentIds, maxStudent, enrolledCount, deduct, courseId, onSuccess,
}: EnrollStudentDialogProps) {
  const [keyword, setKeyword] = useState("");
  const [allStudents, setAllStudents] = useState<StudentOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<StudentOption[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null);

  // 加载学生列表（无关键词时加载全部，有关键词时搜索）
  const fetchStudents = useCallback(async (q?: string) => {
    if (!campusId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ simple: "true", campusId });
      if (courseId) params.set("courseId", courseId);
      if (q?.trim()) params.set("keyword", q);
      const res = await fetch(`/api/students?${params}`);
      const j = await res.json();
      if (j.success) setAllStudents(j.data || []);
    } finally {
      setLoading(false);
    }
  }, [campusId, courseId]);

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
          {maxStudent > 0 && (
            <p className="text-xs text-muted-foreground">
              班级上限 {maxStudent} 人，已报名 {enrolledCount} 人，还可添加 {Math.max(0, maxStudent - enrolledCount)} 人
            </p>
          )}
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

        {/* 学生列表（可点选） */}
        <div className="max-h-[50vh] overflow-y-auto border rounded-md">
          {loading && (
            <div className="flex items-center justify-center py-4 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />加载中...
            </div>
          )}
          {!loading && visibleStudents.length === 0 && (
            <p className="text-center text-sm text-muted-foreground py-4">
              {keyword ? "未找到匹配的学生" : "该校区暂无可添加的学生"}
            </p>
          )}
          {!loading && visibleStudents.map((s) => {
            const isSelected = selectedIds.has(s.id);
            const insufficient = deduct > 0 && s.remainHours < deduct;
            return (
              <div
                key={s.id}
                className={`flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-muted ${isSelected ? "bg-primary/5" : ""} ${insufficient ? "opacity-60" : ""}`}
                onClick={() => toggleStudent(s)}
              >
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
