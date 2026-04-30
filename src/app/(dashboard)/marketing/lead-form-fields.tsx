"use client";

import {
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { UseFormReturn } from "react-hook-form";
import type { CreateLeadInput } from "@/schemas/lead";
import { useRoleName } from "@/hooks/use-role-names";

// 来源渠道选项
export const CHANNELS = [
  { label: "自然到访", value: "natural" },
  { label: "线上推广", value: "online" },
  { label: "线下活动", value: "offline" },
  { label: "转介绍", value: "referral" },
  { label: "合作渠道", value: "partner" },
  { label: "电销", value: "telemarketing" },
  { label: "其他", value: "other" },
];

/** 把 channel code 翻译成中文 label；空值或未知 code 返回 fallback */
export function getChannelLabel(code: string | null | undefined, fallback = "-"): string {
  if (!code) return fallback;
  return CHANNELS.find((c) => c.value === code)?.label ?? code;
}

// 用户下拉选项类型
export interface UserOption {
  id: string;
  nickname: string;
}

interface LeadFormFieldsProps {
  form: UseFormReturn<CreateLeadInput>;
  users: UserOption[];
  isSales?: boolean;
}

/** 线索表单字段组件 */
export function LeadFormFields({ form, users, isSales }: LeadFormFieldsProps) {
  const salesRoleName = useRoleName("sales");
  return (
    <>
      {/* 学生姓名 */}
      <FormField
        control={form.control}
        name="studentName"
        render={({ field }) => (
          <FormItem>
            <FormLabel>学生姓名 *</FormLabel>
            <FormControl>
              <Input placeholder="请输入学生姓名" {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      {/* 联系电话 */}
      <FormField
        control={form.control}
        name="studentMobile"
        render={({ field }) => (
          <FormItem>
            <FormLabel>联系电话 *</FormLabel>
            <FormControl>
              <Input placeholder="请输入手机号" {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      {/* 性别 */}
      <FormField
        control={form.control}
        name="studentGender"
        render={({ field }) => (
          <FormItem>
            <FormLabel>性别</FormLabel>
            <Select
              value={field.value?.toString()}
              onValueChange={(v) => field.onChange(Number(v))}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder="请选择" />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value="1">男</SelectItem>
                <SelectItem value="2">女</SelectItem>
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      {/* 课程顾问（必填；sales 角色自动锁定为自己） */}
      <FormField
        control={form.control}
        name="salesUserId"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{salesRoleName} *</FormLabel>
            <Select value={field.value} onValueChange={field.onChange} disabled={isSales}>
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder={`请选择${salesRoleName}`} />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {users.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.nickname}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      {/* 来源渠道 */}
      <FormField
        control={form.control}
        name="channel"
        render={({ field }) => (
          <FormItem>
            <FormLabel>来源渠道</FormLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <FormControl>
                <SelectTrigger>
                  <SelectValue placeholder="请选择" />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {CHANNELS.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      {/* 细分渠道 */}
      <FormField
        control={form.control}
        name="channelDetail"
        render={({ field }) => (
          <FormItem>
            <FormLabel>细分渠道</FormLabel>
            <FormControl>
              <Input placeholder="具体渠道来源" {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      {/* 备注 */}
      <FormField
        control={form.control}
        name="remark"
        render={({ field }) => (
          <FormItem>
            <FormLabel>备注</FormLabel>
            <FormControl>
              <Textarea placeholder="线索备注" rows={3} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  );
}
