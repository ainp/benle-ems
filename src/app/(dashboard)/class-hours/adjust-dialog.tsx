"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { formatMoney } from "@/lib/money";
import type { ClassHourRow } from "./types";

interface AdjustDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ClassHourRow | null;
  adjustType: string;
  onAdjustTypeChange: (value: string) => void;
  adjustPeriod: string;
  onAdjustPeriodChange: (value: string) => void;
  adjustRemark: string;
  onAdjustRemarkChange: (value: string) => void;
  onSubmit: () => void;
}

// 课时调整申请弹窗
export function AdjustDialog({
  open, onOpenChange, target,
  adjustType, onAdjustTypeChange,
  adjustPeriod, onAdjustPeriodChange,
  adjustRemark, onAdjustRemarkChange,
  onSubmit,
}: AdjustDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>课时调整申请</DialogTitle>
        </DialogHeader>
        {target && (
          <Card className="bg-muted/50">
            <CardContent className="py-3">
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div><span className="text-muted-foreground">学生：</span>{target.student.name}</div>
                <div><span className="text-muted-foreground">课程：</span>{target.course?.name || "-"}</div>
                <div><span className="text-muted-foreground">当前余额：</span>{target.periodRemains}课时</div>
                <div><span className="text-muted-foreground">学费余额：</span>{formatMoney(target.tuitionRemains)}</div>
              </div>
            </CardContent>
          </Card>
        )}
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">调整类型 *</label>
            <Select value={adjustType} onValueChange={onAdjustTypeChange}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ADD">增加课时</SelectItem>
                <SelectItem value="DEDUCT">减少课时</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">调整课时数 *</label>
            <Input type="number" value={adjustPeriod}
              onChange={(e) => onAdjustPeriodChange(e.target.value)}
              placeholder="请输入课时数" min="1" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">备注</label>
            <Input value={adjustRemark}
              onChange={(e) => onAdjustRemarkChange(e.target.value)}
              placeholder="调整原因" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={onSubmit}>提交申请</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
