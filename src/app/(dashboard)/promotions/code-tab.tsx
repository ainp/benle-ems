"use client";

// 优惠码标签页组件（含批量生成弹窗）

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { PromotionCode, codeStatusMap, concessionLabel } from "./types";

interface CodeTabProps {
  codes: PromotionCode[];
  loading: boolean;
  total: number;
  page: number;
  onPageChange: (page: number) => void;
  onBatchCreated: () => void;
}

export function CodeTab({ codes, loading, total, page, onPageChange, onBatchCreated }: CodeTabProps) {
  // 批量生成弹窗状态
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchCount, setBatchCount] = useState("10");
  const [batchDeduct, setBatchDeduct] = useState("");
  const { mutate } = useMutation();

  // 批量生成优惠码
  async function handleBatchCreate() {
    const amt = parseFloat(batchDeduct);
    if (!amt || amt <= 0) { toast.error("请输入正确的抵扣金额"); return; }
    const result = await mutate("/api/promotion-codes/batch", "POST", {
      count: parseInt(batchCount, 10) || 10,
      concessionType: 1,
      deductAmount: Math.round(amt * 100),
    });
    if (result) {
      toast.success("优惠码生成成功");
      setBatchOpen(false);
      setBatchDeduct("");
      onBatchCreated();
    } else {
      toast.error("生成失败");
    }
  }

  return (
    <>
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setBatchOpen(true)}>批量生成</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : codes.length === 0 ? (
        <p className="text-center text-muted-foreground py-16">暂无优惠码</p>
      ) : (
        <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>优惠码</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>优惠方式</TableHead>
                <TableHead>批次</TableHead>
                <TableHead>有效期</TableHead>
                <TableHead>使用时间</TableHead>
                <TableHead>创建时间</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {codes.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-mono font-medium">{c.code}</TableCell>
                  <TableCell>{codeStatusMap[c.status] ?? c.status}</TableCell>
                  <TableCell>{concessionLabel(c.concessionType, c.deductAmount, c.discount)}</TableCell>
                  <TableCell className="max-w-24 truncate text-xs">{c.batchId}</TableCell>
                  <TableCell>{c.endDate ? new Date(c.endDate).toLocaleDateString() : "长期"}</TableCell>
                  <TableCell>{c.usedAt ? new Date(c.usedAt).toLocaleDateString() : "-"}</TableCell>
                  <TableCell>{new Date(c.createdAt).toLocaleDateString()}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {total > 20 && (
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)} onClick={() => onPageChange(page + 1)}>下一页</Button>
        </div>
      )}

      {/* 批量生成优惠码弹窗 */}
      <Dialog open={batchOpen} onOpenChange={setBatchOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>批量生成优惠码</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>数量</Label>
              <Input type="number" value={batchCount} onChange={(e) => setBatchCount(e.target.value)} min={1} max={1000} />
            </div>
            <div className="space-y-2">
              <Label>抵扣金额（元）</Label>
              <Input type="number" value={batchDeduct} onChange={(e) => setBatchDeduct(e.target.value)} placeholder="例如: 100" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBatchOpen(false)}>取消</Button>
            <Button onClick={handleBatchCreate}>确认生成</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
