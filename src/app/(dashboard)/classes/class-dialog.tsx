"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import type { ClassRow, CampusOption, CourseOption } from "./types";

// 班级创建/编辑弹窗的属性
interface ClassDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editClass: ClassRow | null;
  campuses: CampusOption[];
  courses: CourseOption[];
  // 表单状态
  className: string;
  onClassNameChange: (v: string) => void;
  classCampusId: string;
  onClassCampusIdChange: (v: string) => void;
  classCourseId: string;
  onClassCourseIdChange: (v: string) => void;
  classDeduct: string;
  onClassDeductChange: (v: string) => void;
  classMaxStudent: string;
  onClassMaxStudentChange: (v: string) => void;
  classSeasonTag: string;
  onClassSeasonTagChange: (v: string) => void;
  onSave: () => void;
}

export function ClassDialog({
  open, onOpenChange, editClass,
  campuses, courses,
  className, onClassNameChange,
  classCampusId, onClassCampusIdChange,
  classCourseId, onClassCourseIdChange,
  classDeduct, onClassDeductChange,
  classMaxStudent, onClassMaxStudentChange,
  classSeasonTag, onClassSeasonTagChange,
  onSave,
}: ClassDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editClass ? "编辑班级" : "新增班级"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="className" className="text-sm font-medium">班级名称 *</label>
            <Input id="className" value={className} onChange={(e) => onClassNameChange(e.target.value)} placeholder="请输入班级名称" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label htmlFor="classCampus" className="text-sm font-medium">校区 *</label>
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
              <label className="text-sm font-medium">课程</label>
              <Select value={classCourseId} onValueChange={onClassCourseIdChange}>
                <SelectTrigger><SelectValue placeholder="选择课程" /></SelectTrigger>
                <SelectContent>
                  {courses.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div className="space-y-2">
              <label htmlFor="classDeduct" className="text-sm font-medium">扣课时数</label>
              <Input id="classDeduct" type="number" value={classDeduct} onChange={(e) => onClassDeductChange(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label htmlFor="classMaxStudent" className="text-sm font-medium">最大人数</label>
              <Input id="classMaxStudent" type="number" value={classMaxStudent} onChange={(e) => onClassMaxStudentChange(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label htmlFor="classSeasonTag" className="text-sm font-medium">学期标签</label>
              <Input id="classSeasonTag" value={classSeasonTag} onChange={(e) => onClassSeasonTagChange(e.target.value)} placeholder="2026_spring" />
            </div>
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
