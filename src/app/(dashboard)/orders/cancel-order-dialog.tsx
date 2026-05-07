"use client";

import { useEffect, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle } from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  Form, FormField, FormItem, FormLabel, FormControl, FormMessage,
} from "@/components/ui/form";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useMutation } from "@/hooks/use-fetch";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import { cancelOrderSchema, type CancelOrderInput } from "@/schemas/order";
import { CANCEL_REASONS, getVisibleReasonsForRoles } from "@/lib/order-cancel-reasons";
import { formatMoney } from "@/lib/money";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  orderNo: string;
  onSuccess: () => void;
}

export function CancelOrderDialog({ open, onOpenChange, orderId, orderNo, onSuccess }: Props) {
  const { roles } = useAuth();
  const { mutate, loading } = useMutation();
  const reasons = useMemo(() => getVisibleReasonsForRoles(roles), [roles]);

  const form = useForm<CancelOrderInput>({
    resolver: zodResolver(cancelOrderSchema),
    mode: "onChange",
    defaultValues: { reasonCode: "customer_request", reason: "", confirmText: "" as "CANCEL" },
  });

  useEffect(() => {
    if (open) form.reset({ reasonCode: "customer_request", reason: "", confirmText: "" as "CANCEL" });
  }, [open, form]);

  const reasonCode = form.watch("reasonCode");
  const minLen = reasonCode ? CANCEL_REASONS[reasonCode].minReasonLength : 2;

  async function onSubmit(values: CancelOrderInput) {
    const result = await mutate(`/api/orders/${orderId}`, "PUT", {
      _action: "cancel",
      ...values,
    }) as {
      releasedAmounts?: { coupon: number; promotionCode: number; deposit: number; payment: number };
      recycledClassHourCount?: number;
    } | null;
    if (!result) return;
    const depositReleased = result.releasedAmounts?.deposit ?? 0;
    const recycled = result.recycledClassHourCount ?? 0;

    // 撤销动作：调 undo-cancel API；失败由 useMutation 自动 toast
    const undo = async () => {
      const r = await fetch(`/api/orders/${orderId}/undo-cancel`, { method: "POST" });
      const j = await r.json();
      if (j.success) {
        toast.success(`订单 ${orderNo} 已恢复`);
        onSuccess();
      } else {
        toast.error(j.error?.message ?? "撤销失败");
      }
    };

    const recycleNote = recycled > 0 ? `；已回收 ${recycled} 个课时账户` : "";
    if (depositReleased > 0) {
      toast.success(
        `订单 ${orderNo} 已取消，释放 ${formatMoney(depositReleased)} 定金到学生账户${recycleNote}`,
        {
          duration: 15000,
          description: "定金钱仍留在系统作可用余额。如需现金退款到银行卡，请到学生详情页定金 tab 单独发起退款审批。",
          action: { label: "撤销", onClick: undo },
        },
      );
    } else {
      toast.success(`订单 ${orderNo} 已取消${recycleNote}`, {
        duration: 15000,
        action: { label: "撤销", onClick: undo },
      });
    }
    onOpenChange(false);
    onSuccess();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            取消订单 {orderNo}
          </DialogTitle>
          <DialogDescription>
            取消后将：① 释放优惠券/优惠码/定金 ② 回收订单中所有未消耗的课时账户
            ③ 关闭未支付的支付单（含微信/支付宝支付通道）。
            <br />
            <span className="text-amber-700">⚠️ 若任一课时已开始消耗，系统会拒绝取消，请改走退款流程。</span>
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="reasonCode"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>取消原因 <span className="text-destructive">*</span></FormLabel>
                  <FormControl>
                    <RadioGroup
                      value={field.value}
                      onValueChange={field.onChange}
                      className="grid grid-cols-2 gap-2"
                    >
                      {reasons.map((r) => (
                        <label
                          key={r.code}
                          className="flex items-center gap-2 rounded-md border p-2 cursor-pointer hover:bg-accent has-[:checked]:border-destructive has-[:checked]:bg-destructive/5"
                        >
                          <RadioGroupItem value={r.code} id={`reason-${r.code}`} />
                          <span className="text-sm">{r.label}</span>
                        </label>
                      ))}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="reason"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    备注 <span className="text-destructive">*</span>
                    <span className="ml-2 text-xs text-muted-foreground">至少 {minLen} 字</span>
                  </FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      rows={3}
                      placeholder={
                        minLen >= 10
                          ? "请详细说明原因（如：客户实际未下单/价格录入错误/数据修复等，至少 10 字）"
                          : "请简要说明原因"
                      }
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="confirmText"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    确认 <span className="text-destructive">*</span>
                    <span className="ml-2 text-xs text-muted-foreground">输入 <code className="font-mono bg-muted px-1 rounded">CANCEL</code> 确认</span>
                  </FormLabel>
                  <FormControl>
                    <Input {...field} placeholder="CANCEL" autoComplete="off" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
                返回
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={loading || !form.formState.isValid}
              >
                {loading ? "取消中..." : "确认取消"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
