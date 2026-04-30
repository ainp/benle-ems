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
import { useAuth } from "@/hooks/use-auth";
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
  const { roles, userId: currentUserId } = useAuth();
  const isSales = roles.includes("sales");

  // 仅加载 sales 角色的用户（用于课程顾问下拉）
  useEffect(() => {
    if (open && campusId) {
      fetchUsers(`/api/users?campusId=${campusId}&simple=true&roleCode=sales&pageSize=100`);
    }
  }, [open, campusId]);

  // sales 角色默认填自己
  const defaultSalesUserId = isSales ? currentUserId : "";

  const form = useForm<CreateLeadInput>({
    resolver: zodResolver(createLeadSchema),
    defaultValues: {
      campusId,
      studentName: editData?.student.name ?? "",
      studentMobile: editData?.student.mobile ?? "",
      studentGender: editData?.student.gender ?? undefined,
      channel: editData?.channel ?? "",
      channelDetail: editData?.channelDetail ?? "",
      salesUserId: editData?.salesUser?.id ?? defaultSalesUserId,
      remark: "",
    },
  });

  // 打开时重设表单值
  useEffect(() => {
    if (!open) return;
    if (editData) {
      form.reset({
        campusId,
        studentName: editData.student.name,
        studentMobile: editData.student.mobile ?? "",
        studentGender: editData.student.gender ?? undefined,
        channel: editData.channel ?? "",
        channelDetail: editData.channelDetail ?? "",
        salesUserId: editData.salesUser?.id ?? defaultSalesUserId,
        remark: "",
      });
    } else {
      form.reset({
        campusId,
        studentName: "",
        studentMobile: "",
        studentGender: undefined,
        channel: "",
        channelDetail: "",
        salesUserId: defaultSalesUserId,
        remark: "",
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editData?.id]);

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
            <LeadFormFields form={form} users={users} isSales={isSales} />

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
