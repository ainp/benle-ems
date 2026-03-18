"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { createLeadSchema, type CreateLeadInput } from "@/schemas/lead";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Form } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { useMutation, usePaginatedFetch } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { useEffect } from "react";
import type { LeadRow } from "./lead-columns";
import { LeadFormFields, type UserOption } from "./lead-form-fields";

interface LeadFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campusId: string;
  editData?: LeadRow | null;
  onSuccess: () => void;
}

export function LeadFormDialog({
  open,
  onOpenChange,
  campusId,
  editData,
  onSuccess,
}: LeadFormDialogProps) {
  const isEdit = !!editData;
  const { mutate, loading } = useMutation();
  const { data: users, fetchData: fetchUsers } = usePaginatedFetch<UserOption>();

  // 加载当前校区的用户列表（用于课程顾问下拉）
  useEffect(() => {
    if (open && campusId) {
      fetchUsers(`/api/users?campusId=${campusId}&simple=true&pageSize=100`);
    }
  }, [open, campusId]);

  const form = useForm<CreateLeadInput>({
    resolver: zodResolver(createLeadSchema),
    defaultValues: {
      campusId,
      studentName: editData?.student.name ?? "",
      studentMobile: editData?.student.mobile ?? "",
      studentGender: editData?.student.gender ?? undefined,
      channel: editData?.channel ?? "",
      channelDetail: editData?.channelDetail ?? "",
      salesUserId: editData?.salesUser?.id ?? "",
      remark: "",
    },
  });

  // 编辑模式时重设表单值
  if (open && editData && form.getValues("studentName") !== editData.student.name) {
    form.reset({
      campusId,
      studentName: editData.student.name,
      studentMobile: editData.student.mobile ?? "",
      studentGender: editData.student.gender ?? undefined,
      channel: editData.channel ?? "",
      channelDetail: editData.channelDetail ?? "",
      salesUserId: editData.salesUser?.id ?? "",
      remark: "",
    });
  }

  async function onSubmit(data: CreateLeadInput) {
    const url = isEdit ? `/api/leads/${editData.id}` : "/api/leads";
    const method = isEdit ? "PUT" : "POST";
    const result = await mutate(url, method, data);

    if (result) {
      toast.success(isEdit ? "线索更新成功" : "线索创建成功");
      form.reset();
      onOpenChange(false);
      onSuccess();
    } else {
      toast.error("操作失败，请重试");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>{isEdit ? "编辑线索" : "新增线索"}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <LeadFormFields form={form} users={users} />

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? "保存中..." : "保存"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
