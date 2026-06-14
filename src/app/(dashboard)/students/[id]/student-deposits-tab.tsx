"use client";

// 学生详情 - 定金管理 Tab（两步流程：收取定金→支付弹窗）

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Plus, CreditCard, Coins } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { format } from "date-fns";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { PaymentDialog } from "@/components/payment-dialog";
import { type DepositRecord, DEPOSIT_STATUS } from "./student-detail-types";

const REVIEW_LABEL: Record<number, string> = {
  1: "凭证待审核",
  3: "审核被拒",
};

interface StudentDepositsTabProps {
  studentId: string;
  campusId: string;
}

export function StudentDepositsTab({ studentId, campusId }: StudentDepositsTabProps) {
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [depositsLoading, setDepositsLoading] = useState(false);
  const [showDepositDialog, setShowDepositDialog] = useState(false);
  const [depositAmount, setDepositAmount] = useState("");
  const [depositRemark, setDepositRemark] = useState("");
  const [depositSubmitting, setDepositSubmitting] = useState(false);
  const [refundingId, setRefundingId] = useState<string | null>(null);

  // 支付弹窗状态
  const [payingDeposit, setPayingDeposit] = useState<DepositRecord | null>(null);

  const loadDeposits = useCallback(async () => {
    setDepositsLoading(true);
    try {
      const res = await fetch(`/api/deposits?studentId=${studentId}`);
      const json = await res.json();
      if (json.success) setDeposits(json.data);
    } finally {
      setDepositsLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    loadDeposits();
  }, [loadDeposits]);

  // 收取定金 → 创建后自动弹出支付弹窗
  async function handleCreateDeposit() {
    const amountYuan = parseFloat(depositAmount);
    if (!amountYuan || amountYuan <= 0) return;
    setDepositSubmitting(true);
    try {
      const res = await fetch("/api/deposits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId,
          campusId,
          amount: Math.round(amountYuan * 100),
          remark: depositRemark || undefined,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setShowDepositDialog(false);
        setDepositAmount("");
        setDepositRemark("");
        // 刷新列表后自动弹出支付弹窗
        await loadDeposits();
        const newDeposit: DepositRecord = json.data;
        setPayingDeposit({
          ...newDeposit,
          amount: newDeposit.amount,
        });
        toast.success("定金创建成功，请选择支付方式");
      } else {
        toast.error(json.error?.message || "收取定金失败");
      }
    } catch {
      toast.error("收取定金失败");
    } finally {
      setDepositSubmitting(false);
    }
  }

  async function handleRefundDeposit(depositId: string) {
    try {
      const res = await fetch("/api/deposits", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: depositId }),
      });
      const json = await res.json();
      if (json.success) {
        setRefundingId(null);
        loadDeposits();
      }
    } catch {
      setRefundingId(null);
    }
  }

  // 获取定金操作按钮
  function getDepositActions(dep: DepositRecord) {
    // 待支付：显示"去支付"按钮
    if (dep.status === 0) {
      // 审核被拒或尚未提交凭证 → 可以去支付
      const canPay = !dep.payment || dep.payment.reviewStatus === 0 || dep.payment.reviewStatus === 3;
      if (canPay) {
        return (
          <Button
            variant="default"
            size="sm"
            onClick={() => setPayingDeposit(dep)}
          >
            <CreditCard className="mr-1 h-3.5 w-3.5" />
            去支付
          </Button>
        );
      }
      return null;
    }
    // 可用：显示退还按钮
    if (dep.status === 1) {
      return (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setRefundingId(dep.id)}
        >
          退还
        </Button>
      );
    }
    return null;
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">定金记录</CardTitle>
          <Button size="sm" onClick={() => setShowDepositDialog(true)}>
            <Plus className="mr-1 h-4 w-4" />收取定金
          </Button>
        </CardHeader>
        <CardContent>
          {depositsLoading ? (
            <p className="py-4 text-center text-muted-foreground">加载中...</p>
          ) : deposits.length > 0 ? (
            <div className="space-y-3">
              {deposits.map((dep) => {
                const st = DEPOSIT_STATUS[dep.status] || DEPOSIT_STATUS[1];
                return (
                  <div key={dep.id} className="flex items-center justify-between rounded-lg border p-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{formatMoney(dep.amount)}</span>
                        <Badge variant={st.variant}>{st.label}</Badge>
                        {/* 凭证审核状态 */}
                        {dep.payment && dep.payment.reviewStatus === 1 && (
                          <Badge variant="outline" className="text-amber-600 border-amber-300">
                            {REVIEW_LABEL[1]}
                          </Badge>
                        )}
                        {dep.payment && dep.payment.reviewStatus === 3 && (
                          <Badge variant="outline" className="text-red-600 border-red-300">
                            {REVIEW_LABEL[3]}
                          </Badge>
                        )}
                      </div>
                      {dep.remark && <p className="text-xs text-muted-foreground">{dep.remark}</p>}
                      <p className="text-xs text-muted-foreground">
                        收取时间: {format(new Date(dep.createdAt), "yyyy-MM-dd HH:mm")}
                        {dep.appliedAt && ` · 抵扣时间: ${format(new Date(dep.appliedAt), "yyyy-MM-dd HH:mm")}`}
                        {dep.refundedAt && ` · 退还时间: ${format(new Date(dep.refundedAt), "yyyy-MM-dd HH:mm")}`}
                      </p>
                    </div>
                    {getDepositActions(dep)}
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState size="sm" icon={Coins} title="暂无定金记录" />
          )}
        </CardContent>
      </Card>

      {/* 收取定金 Dialog */}
      <Dialog open={showDepositDialog} onOpenChange={setShowDepositDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>收取定金</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>金额（元）</Label>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                placeholder="请输入金额"
                value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>备注</Label>
              <Textarea
                placeholder="选填"
                value={depositRemark}
                onChange={(e) => setDepositRemark(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDepositDialog(false)}>取消</Button>
            <Button
              onClick={handleCreateDeposit}
              disabled={depositSubmitting || !depositAmount || parseFloat(depositAmount) <= 0}
            >
              {depositSubmitting ? "提交中..." : "确认收取"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 支付弹窗（通用组件） */}
      {payingDeposit && (
        <PaymentDialog
          open={!!payingDeposit}
          onOpenChange={(open) => { if (!open) setPayingDeposit(null); }}
          bizType="deposit"
          bizId={payingDeposit.id}
          amount={payingDeposit.amount}
          campusId={campusId}
          onSuccess={() => {
            setPayingDeposit(null);
            loadDeposits();
          }}
        />
      )}

      {/* 退还确认 AlertDialog */}
      <AlertDialog open={!!refundingId} onOpenChange={(open) => !open && setRefundingId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认退还定金？</AlertDialogTitle>
            <AlertDialogDescription>
              退还后该定金将不可再用于订单抵扣，此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => refundingId && handleRefundDeposit(refundingId)}>
              确认退还
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
