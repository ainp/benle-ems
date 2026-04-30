"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { HolidayRow } from "./settings-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editHoliday: HolidayRow | null;
  year: number;
  onSuccess: () => void;
}

export function HolidayFormDialog({ open, onOpenChange, editHoliday, year, onSuccess }: Props) {
  const { mutate } = useMutation();
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [level, setLevel] = useState("1");
  const [remark, setRemark] = useState("");

  useEffect(() => {
    if (open && editHoliday) {
      setName(editHoliday.name);
      setStartDate(editHoliday.startDate.slice(0, 10));
      setEndDate(editHoliday.endDate.slice(0, 10));
      setLevel(String(editHoliday.level));
      setRemark(editHoliday.remark || "");
    } else if (open) {
      setName("");
      setStartDate("");
      setEndDate("");
      setLevel("1");
      setRemark("");
    }
  }, [open, editHoliday]);

  async function handleSave() {
    if (!name || !startDate || !endDate) {
      toast.error("请填写完整信息");
      return;
    }
    if (startDate > endDate) {
      toast.error("开始日期不能晚于结束日期");
      return;
    }
    const body = {
      name,
      startDate,
      endDate,
      level: Number(level),
      year,
      remark: remark || undefined,
    };
    const url = editHoliday ? `/api/holidays/${editHoliday.id}` : "/api/holidays";
    const method = editHoliday ? "PUT" : "POST";
    const result = await mutate(url, method, body);
    if (result) {
      toast.success(editHoliday ? "更新成功" : "创建成功");
      onOpenChange(false);
      onSuccess();
    } else {
      toast.error("操作失败");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editHoliday ? "编辑假期" : "新增假期"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">假期名称 *</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：春节（核心）" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">开始日期 *</label>
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">结束日期 *</label>
              <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">级别 *</label>
            <Select value={level} onValueChange={setLevel}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">强制停课（排课时硬性跳过）</SelectItem>
                <SelectItem value="2">建议停课（排课时警告提醒）</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">备注</label>
            <Textarea value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="可选" rows={2} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSave}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
