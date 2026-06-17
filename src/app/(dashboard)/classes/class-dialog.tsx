"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Trash2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import type { ClassRow, CampusOption, CourseOption } from "./types";
import {
  getCourseDeliveryMode,
  SEASONALITY,
  SEASONS,
  SEASON_LABELS,
  getSeasonYearCandidates,
  type Season,
} from "@/lib/course-mode";

interface TeacherOption { id: string; nickname: string }
interface ClassroomOption { id: string; name: string; maxStudent: number }
interface TeacherEntry { userId: string; type: number }
interface LevelOption { value: string; status: number }

// 扣课时数选项
const DEDUCT_OPTIONS = ["2", "4"];

// 教师课时数选项
const TEACHER_DEDUCT_OPTIONS = ["1", "2"];

// 课程下拉笛卡尔积值编码：rolling=courseId；seasonal=`courseId|season|seasonYear`
const SEP = "|";

function encodeCourseValue(courseId: string, season: string | null, seasonYear: number | null): string {
  if (!courseId) return "";
  if (season && seasonYear != null) return `${courseId}${SEP}${season}${SEP}${seasonYear}`;
  return courseId;
}

function decodeCourseValue(value: string): { courseId: string; season: string | null; seasonYear: number | null } {
  if (!value) return { courseId: "", season: null, seasonYear: null };
  const parts = value.split(SEP);
  if (parts.length === 3) {
    return { courseId: parts[0], season: parts[1], seasonYear: parseInt(parts[2], 10) };
  }
  return { courseId: parts[0], season: null, seasonYear: null };
}

// 班级创建/编辑弹窗的属性
interface ClassDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editClass: ClassRow | null;
  campuses: CampusOption[];
  courses: CourseOption[];
  teacherOptions: TeacherOption[];
  classroomOptions: ClassroomOption[];
  levelOptions: LevelOption[];
  // 表单状态
  className: string;
  onClassNameChange: (v: string) => void;
  classCampusId: string;
  onClassCampusIdChange: (v: string) => void;
  classCourseId: string;
  onClassCourseIdChange: (v: string) => void;
  classSeason: string | null;
  onClassSeasonChange: (v: string | null) => void;
  classSeasonYear: number | null;
  onClassSeasonYearChange: (v: number | null) => void;
  classAccountType: string | null;
  onClassAccountTypeChange: (v: string | null) => void;
  classDeduct: string;
  onClassDeductChange: (v: string) => void;
  classTeacherDeduct: string;
  onClassTeacherDeductChange: (v: string) => void;
  classLevel: string;
  onClassLevelChange: (v: string) => void;
  classClassroomId: string;
  onClassClassroomIdChange: (v: string) => void;
  classTotalPeriod: string;
  onClassTotalPeriodChange: (v: string) => void;
  classStartTime: string;
  onClassStartTimeChange: (v: string) => void;
  classEndTime: string;
  onClassEndTimeChange: (v: string) => void;
  classTeachers: TeacherEntry[];
  onClassTeachersChange: (v: TeacherEntry[]) => void;
  onSave: () => void;
}

export function ClassDialog({
  open, onOpenChange, editClass,
  campuses, courses, teacherOptions, classroomOptions, levelOptions,
  className, onClassNameChange,
  classCampusId, onClassCampusIdChange,
  classCourseId, onClassCourseIdChange,
  classSeason, onClassSeasonChange,
  classSeasonYear, onClassSeasonYearChange,
  classAccountType, onClassAccountTypeChange,
  classDeduct, onClassDeductChange,
  classTeacherDeduct, onClassTeacherDeductChange,
  classLevel, onClassLevelChange,
  classClassroomId, onClassClassroomIdChange,
  classTotalPeriod, onClassTotalPeriodChange,
  classStartTime, onClassStartTimeChange,
  classEndTime, onClassEndTimeChange,
  classTeachers, onClassTeachersChange,
  onSave,
}: ClassDialogProps) {
  function addTeacher() {
    onClassTeachersChange([...classTeachers, { userId: "", type: 1 }]);
  }

  function removeTeacher(idx: number) {
    onClassTeachersChange(classTeachers.filter((_, i) => i !== idx));
  }

  function updateTeacher(idx: number, field: "userId" | "type", value: string | number) {
    const next = [...classTeachers];
    next[idx] = { ...next[idx], [field]: value };
    onClassTeachersChange(next);
  }

  const currentValue = useMemo(
    () => encodeCourseValue(classCourseId, classSeason, classSeasonYear),
    [classCourseId, classSeason, classSeasonYear],
  );

  // 笛卡尔积展开课程下拉：rolling=1 项；seasonal=4 季×3 学年=12 项
  // 编辑模式下若当前 (courseId, season, seasonYear) 不在 ±1 学年候选中，兜底插到首位带「（当前）」后缀
  const courseOptions = useMemo(() => {
    const seasonYearCandidates = getSeasonYearCandidates();
    const opts: { value: string; label: string; courseId: string; season: string | null; seasonYear: number | null }[] = [];
    for (const c of courses) {
      if (c.isDualAccount) {
        // 现行体系：课程下拉只 1 项,账户类型在单独选择器选(不展开季节笛卡尔积)
        opts.push({ value: encodeCourseValue(c.id, null, null), label: c.name, courseId: c.id, season: null, seasonYear: null });
      } else if (getCourseDeliveryMode(c) === SEASONALITY.ROLLING) {
        opts.push({
          value: encodeCourseValue(c.id, null, null),
          label: c.name,
          courseId: c.id,
          season: null,
          seasonYear: null,
        });
      } else {
        for (const year of seasonYearCandidates) {
          for (const s of SEASONS) {
            opts.push({
              value: encodeCourseValue(c.id, s, year),
              label: `${c.name} · ${year}${SEASON_LABELS[s as Season]}`,
              courseId: c.id,
              season: s,
              seasonYear: year,
            });
          }
        }
      }
    }
    if (currentValue && !opts.some((o) => o.value === currentValue)) {
      const courseRow = courses.find((c) => c.id === classCourseId);
      if (courseRow) {
        const seasonLabel = classSeason && classSeasonYear != null
          ? ` · ${classSeasonYear}${SEASON_LABELS[classSeason as Season] ?? classSeason}`
          : "";
        opts.unshift({
          value: currentValue,
          label: `${courseRow.name}${seasonLabel}（当前）`,
          courseId: classCourseId,
          season: classSeason,
          seasonYear: classSeasonYear,
        });
      }
    }
    return opts;
  }, [courses, currentValue, classCourseId, classSeason, classSeasonYear]);

  function handleCourseChange(value: string) {
    const decoded = decodeCourseValue(value);
    onClassCourseIdChange(decoded.courseId);
    onClassSeasonChange(decoded.season);
    onClassSeasonYearChange(decoded.seasonYear);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editClass ? "编辑班级" : "新增班级"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
          {/* 班级名称 */}
          <div className="space-y-2">
            <label htmlFor="className" className="text-sm font-medium">班级名称 *</label>
            <Input id="className" value={className} onChange={(e) => onClassNameChange(e.target.value)} placeholder="请输入班级名称" />
          </div>

          {/* 校区 + 课程 */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">校区 *</label>
              <Select value={classCampusId} onValueChange={onClassCampusIdChange}>
                <SelectTrigger><SelectValue placeholder="选择校区" /></SelectTrigger>
                <SelectContent>
                  {campuses.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">课程 *</label>
              <Select value={currentValue} onValueChange={handleCourseChange}>
                <SelectTrigger><SelectValue placeholder="选择课程（旧体系含季节学年）" /></SelectTrigger>
                <SelectContent>
                  {courseOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* 课时账户类型(仅现行体系课程显示,替代季节学年) */}
          {(() => {
            const selectedCourse = courses.find((c) => c.id === classCourseId);
            if (!selectedCourse?.isDualAccount) return null;
            return (
              <div className="space-y-2">
                <label className="text-sm font-medium">课时账户类型 *</label>
                <Select value={classAccountType ?? ""} onValueChange={onClassAccountTypeChange} disabled={!!editClass}>
                  <SelectTrigger><SelectValue placeholder="选择正规课 / 假期课" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="regular">正规课账户（春/秋/不分季节）</SelectItem>
                    <SelectItem value="holiday">假期课账户（暑/寒）</SelectItem>
                  </SelectContent>
                </Select>
                {editClass && <p className="text-xs text-muted-foreground">账户类型建班时已定，不可修改</p>}
              </div>
            );
          })()}

          {/* 教室 + 级别 */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">教室 *</label>
              <Select value={classClassroomId || "__none__"} onValueChange={(v) => onClassClassroomIdChange(v === "__none__" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="选择教室" /></SelectTrigger>
                <SelectContent>
                  {classroomOptions.map((r) => (
                    <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">级别 *</label>
              <Select value={classLevel || "__none__"} onValueChange={(v) => onClassLevelChange(v === "__none__" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="选择级别" /></SelectTrigger>
                <SelectContent>
                  {(() => {
                    const enabled = levelOptions.filter((l) => l.status === 1).map((l) => l.value);
                    // 编辑旧班级时若当前值已停用/已删除，仍要保留供显示
                    const shown = classLevel && !enabled.includes(classLevel) ? [classLevel, ...enabled] : enabled;
                    return shown.map((lv) => (
                      <SelectItem key={lv} value={lv}>{lv}</SelectItem>
                    ));
                  })()}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* 扣课时数 + 教师课时数 */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">扣课时数 *</label>
              <Select value={classDeduct} onValueChange={onClassDeductChange}>
                <SelectTrigger><SelectValue placeholder="选择" /></SelectTrigger>
                <SelectContent>
                  {DEDUCT_OPTIONS.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">教师课时数 *</label>
              <Select value={classTeacherDeduct} onValueChange={onClassTeacherDeductChange}>
                <SelectTrigger><SelectValue placeholder="选择" /></SelectTrigger>
                <SelectContent>
                  {TEACHER_DEDUCT_OPTIONS.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>


          {/* 总课时数 */}
          <div className="space-y-2">
            <label className="text-sm font-medium">总课时数 *</label>
            <Input type="number" min="1" value={classTotalPeriod} onChange={(e) => onClassTotalPeriodChange(e.target.value)} placeholder="请输入总课时数" />
          </div>

          {/* 开课/结课日期 */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">开课日期 *</label>
              <Input type="date" value={classStartTime} onChange={(e) => onClassStartTimeChange(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">结课日期（排课后自动回填）</label>
              <Input type="date" value={classEndTime} onChange={(e) => onClassEndTimeChange(e.target.value)} />
            </div>
          </div>

          {/* 教师列表 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium">教师 *</label>
              <Button type="button" variant="outline" size="sm" onClick={addTeacher}>
                <Plus className="mr-1 h-3 w-3" />添加
              </Button>
            </div>
            {classTeachers.length === 0 && (
              <p className="text-xs text-muted-foreground">暂未分配教师</p>
            )}
            {classTeachers.map((t, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <Select value={t.userId || "__none__"} onValueChange={(v) => updateTeacher(idx, "userId", v === "__none__" ? "" : v)}>
                  <SelectTrigger className="flex-1"><SelectValue placeholder="选择教师" /></SelectTrigger>
                  <SelectContent>
                    {teacherOptions.map((u) => (
                      <SelectItem key={u.id} value={u.id}>{u.nickname}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={String(t.type)} onValueChange={(v) => updateTeacher(idx, "type", Number(v))}>
                  <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">主讲</SelectItem>
                    <SelectItem value="2">助教</SelectItem>
                  </SelectContent>
                </Select>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => removeTeacher(idx)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={onSave}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
