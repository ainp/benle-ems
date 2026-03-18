"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { createFollowUpSchema, type CreateFollowUpInput } from "@/schemas/follow-up";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Form, FormField, FormItem, FormLabel, FormControl, FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadId: string;
  studentId: string;
  campusId: string;
  onSuccess: () => void;
}

export function FollowUpFormDialog({ open, onOpenChange, leadId, studentId, campusId, onSuccess }: Props) {
  const { mutate, loading } = useMutation();

  const form = useForm<CreateFollowUpInput>({
    resolver: zodResolver(createFollowUpSchema),
    defaultValues: {
      studentId,
      leadId,
      campusId,
      contactType: 1,
      detail: "",
      result: "",
      booked: false,
    },
  });

  async function onSubmit(data: CreateFollowUpInput) {
    const result = await mutate("/api/follow-ups", "POST", data);
    if (result) {
      toast.success("沟通记录添加成功");
      form.reset({ studentId, leadId, campusId, contactType: 1, detail: "", result: "", booked: false });
      onOpenChange(false);
      onSuccess();
    } else {
      toast.error("操作失败");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>添加沟通记录</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="contactType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>联系方式 *</FormLabel>
                  <Select value={String(field.value)} onValueChange={(v) => field.onChange(Number(v))}>
                    <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      <SelectItem value="1">电话</SelectItem>
                      <SelectItem value="2">微信</SelectItem>
                      <SelectItem value="3">到访</SelectItem>
                      <SelectItem value="4">面谈</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="intention"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>意向度</FormLabel>
                  <Select value={field.value?.toString() || ""} onValueChange={(v) => field.onChange(v ? Number(v) : undefined)}>
                    <FormControl><SelectTrigger><SelectValue placeholder="请选择" /></SelectTrigger></FormControl>
                    <SelectContent>
                      {[1, 2, 3, 4, 5].map((v) => (
                        <SelectItem key={v} value={String(v)}>
                          {"★".repeat(v)} ({v}分)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="detail"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>沟通详情</FormLabel>
                  <FormControl>
                    <Textarea placeholder="请输入沟通内容" rows={4} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="result"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>跟进结果</FormLabel>
                  <FormControl>
                    <Input placeholder="如: 约访下周三" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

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
