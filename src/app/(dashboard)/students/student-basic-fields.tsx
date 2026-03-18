"use client";

import type { UseFormReturn } from "react-hook-form";
import type { StudentFormInput } from "@/schemas/student";
import {
  FormField, FormItem, FormLabel, FormControl, FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

interface StudentBasicFieldsProps {
  form: UseFormReturn<StudentFormInput>;
}

/** 学生基础信息字段：姓名、昵称、手机号、性别、出生日期 */
export function StudentBasicFields({ form }: StudentBasicFieldsProps) {
  return (
    <>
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
    </>
  );
}
