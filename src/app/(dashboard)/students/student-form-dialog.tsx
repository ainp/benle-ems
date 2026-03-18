"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { studentFormSchema, type StudentFormInput } from "@/schemas/student";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Form, FormField, FormItem, FormLabel, FormControl, FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { SchoolSelect } from "@/components/school-select";
import { GradeCascader } from "@/components/grade-cascader";
import { ResidentialCombobox } from "@/components/residential-combobox";
import { GRADE_TREE } from "@/lib/grade-data";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { StudentRow } from "./student-columns";

interface Props { open: boolean; onOpenChange: (open: boolean) => void; campusId: string; editData?: StudentRow | null; onSuccess: () => void }
interface DetailData { campusSchoolId: string | null; schoolClass: string | null; grade: string | null; detailAddress: string | null }

/** 根据年级值反推所属学段 */
function getGradeCategory(grade: string): string | undefined {
  for (const group of GRADE_TREE) {
    if ((group.children as readonly string[]).includes(grade)) return group.label;
  }
  return undefined;
}

export function StudentFormDialog({ open, onOpenChange, campusId, editData, onSuccess }: Props) {
  const isEdit = !!editData;
  const { mutate, loading } = useMutation();
  const [detail, setDetail] = useState<DetailData | null>(null);
  // 记录当前选中学校的学段（用于联动年级选择器）
  const [schoolLevel, setSchoolLevel] = useState<string | undefined>();

  const defaultVals = { campusId, name: "", nickname: "", mobile: "", gender: undefined as number | undefined, birthday: "", campusSchoolId: null as string | null, schoolClass: "", grade: "", detailAddress: "" };
  const form = useForm<StudentFormInput>({ resolver: zodResolver(studentFormSchema), defaultValues: defaultVals });

  useEffect(() => {
    if (!open) { setDetail(null); setSchoolLevel(undefined); return; }
    if (!editData) { form.reset({ ...defaultVals, campusId }); setSchoolLevel(undefined); return; }
    form.reset({
      campusId, name: editData.name, nickname: editData.nickname ?? "", mobile: editData.mobile ?? "",
      gender: editData.gender ?? undefined, birthday: editData.birthday ? editData.birthday.slice(0, 10) : "",
      campusSchoolId: null, schoolClass: "", grade: "", detailAddress: "",
    });
    fetch(`/api/students/${editData.id}`).then((r) => r.json()).then((json) => {
      if (json.success && json.data.detail) {
        const d = json.data.detail; setDetail(d);
        form.setValue("campusSchoolId", d.campusSchoolId || null);
        form.setValue("schoolClass", d.schoolClass || "");
        form.setValue("grade", d.grade || "");
        form.setValue("detailAddress", d.detailAddress || "");
        // 从已有年级推导学段，用于联动年级选择器
        if (d.grade) setSchoolLevel(getGradeCategory(d.grade));
      }
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editData?.id]);

  async function onSubmit(data: StudentFormInput) {
    if (isEdit) {
      const { campusSchoolId, schoolClass, grade, detailAddress, ...baseData } = data;
      const r1 = await mutate(`/api/students/${editData.id}`, "PUT", baseData);
      if (!r1) { toast.error("更新基础信息失败"); return; }
      const r2 = await mutate(`/api/students/${editData.id}`, "PUT", {
        _type: "detail", campusSchoolId: campusSchoolId || null,
        schoolClass: schoolClass || undefined, grade: grade || undefined, detailAddress: detailAddress || undefined,
      });
      if (!r2) { toast.error("更新详情失败"); return; }
      toast.success("学生更新成功");
    } else {
      const result = await mutate("/api/students", "POST", data);
      if (!result) { toast.error("创建失败"); return; }
      toast.success("学生创建成功");
    }
    form.reset(); onOpenChange(false); onSuccess();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "编辑学生" : "新增学生"}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField control={form.control} name="name" render={({ field }) => (
              <FormItem>
                <FormLabel>学生姓名 *</FormLabel>
                <FormControl><Input placeholder="请输入学生姓名" {...field} /></FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <FormField control={form.control} name="nickname" render={({ field }) => (
              <FormItem>
                <FormLabel>昵称</FormLabel>
                <FormControl><Input placeholder="学生昵称" {...field} /></FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <FormField control={form.control} name="mobile" render={({ field }) => (
              <FormItem>
                <FormLabel>手机号 *</FormLabel>
                <FormControl><Input placeholder="请输入手机号" {...field} /></FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <div className="grid grid-cols-2 gap-4">
              <FormField control={form.control} name="gender" render={({ field }) => (
                <FormItem>
                  <FormLabel>性别</FormLabel>
                  <Select value={field.value?.toString()} onValueChange={(v) => field.onChange(Number(v))}>
                    <FormControl><SelectTrigger><SelectValue placeholder="请选择" /></SelectTrigger></FormControl>
                    <SelectContent>
                      <SelectItem value="1">男</SelectItem>
                      <SelectItem value="2">女</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />

              <FormField control={form.control} name="birthday" render={({ field }) => (
                <FormItem>
                  <FormLabel>出生日期</FormLabel>
                  <FormControl><Input type="date" {...field} /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            </div>

            {/* 学校信息区域 */}
            <Separator />
            <p className="text-sm font-medium text-muted-foreground">学校信息</p>

            <FormField control={form.control} name="campusSchoolId" render={({ field }) => (
              <FormItem>
                <FormLabel>学校</FormLabel>
                <FormControl>
                  <SchoolSelect
                    value={field.value}
                    onChange={(id, level) => {
                      field.onChange(id);
                      if (!id) { setSchoolLevel(undefined); return; }
                      if (level) {
                        setSchoolLevel(level);
                        // 如果已选年级不属于新学段，自动清空
                        const currentGrade = form.getValues("grade");
                        if (currentGrade) {
                          const gradeCategory = getGradeCategory(currentGrade);
                          if (gradeCategory && gradeCategory !== level) form.setValue("grade", "");
                        }
                      }
                    }}
                    campusId={campusId}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <div className="grid grid-cols-2 gap-4">
              <FormField control={form.control} name="grade" render={({ field }) => (
                <FormItem>
                  <FormLabel>年级</FormLabel>
                  <FormControl>
                    <GradeCascader
                      value={field.value || undefined}
                      onChange={(v) => field.onChange(v || "")}
                      defaultCategory={schoolLevel}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )} />

              <FormField control={form.control} name="schoolClass" render={({ field }) => (
                <FormItem>
                  <FormLabel>班级</FormLabel>
                  <FormControl><Input placeholder="如：3班" {...field} /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            </div>

            <FormField control={form.control} name="detailAddress" render={({ field }) => (
              <FormItem>
                <FormLabel>住宅小区</FormLabel>
                <FormControl>
                  <ResidentialCombobox
                    value={field.value || undefined}
                    onChange={field.onChange}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
              <Button type="submit" disabled={loading}>{loading ? "保存中..." : "保存"}</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
