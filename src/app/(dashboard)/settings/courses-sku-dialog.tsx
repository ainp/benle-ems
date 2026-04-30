"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { formatMoney } from "@/lib/money";
import type { CourseRow, CourseSkuRow } from "./settings-types";
import { seasonLabels } from "./settings-types";
import type { SeasonCode } from "./settings-types";
import { SkuFormSheet } from "./sku-form-sheet";

interface Props {
  course: CourseRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSkuChange: () => void;
}

function renderSeasons(csv: string): string {
  const list = (csv.split(",").filter(Boolean) as SeasonCode[]).map((s) => seasonLabels[s] ?? s);
  return list.join("/");
}

export function CoursesSkuDialog({ course, open, onOpenChange, onSkuChange }: Props) {
  const [skus, setSkus] = useState<CourseSkuRow[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingSku, setEditingSku] = useState<CourseSkuRow | null>(null);
  const { mutate } = useMutation();

  useEffect(() => {
    if (course) setSkus(course.skus);
  }, [course]);

  async function handleDeleteSku(skuId: string) {
    const result = await mutate(`/api/skus/${skuId}`, "DELETE");
    if (result) {
      toast.success("规格已删除");
      setSkus((prev) => prev.filter((s) => s.id !== skuId));
      onSkuChange();
    } else toast.error("删除失败，可能有订单关联");
  }

  function openCreate() { setEditingSku(null); setSheetOpen(true); }
  function openEdit(sku: CourseSkuRow) { setEditingSku(sku); setSheetOpen(true); }

  async function refreshCourse() {
    if (!course) return;
    const r = await fetch(`/api/courses/${course.id}`).then((res) => res.json());
    if (r.success) setSkus(r.data.skus ?? []);
  }

  function handleSaved() {
    refreshCourse();
    onSkuChange();
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-5xl">
          <DialogHeader><DialogTitle>管理课时规格 — {course?.name}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">每个规格由 1 期或多期组成；总课时由各期 periodHours 自动汇总。</p>
              <Button size="sm" onClick={openCreate}>新增规格</Button>
            </div>
            {skus.length > 0 ? (
              <div className="rounded-md border max-h-[60vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>规格名</TableHead>
                      <TableHead>标准价</TableHead>
                      <TableHead>优惠价</TableHead>
                      <TableHead>总课时</TableHead>
                      <TableHead>期数</TableHead>
                      <TableHead>期配置</TableHead>
                      <TableHead className="w-24">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {skus.map((sku) => (
                      <TableRow key={sku.id}>
                        <TableCell className="font-medium">{sku.name || `${sku.period}课时包`}</TableCell>
                        <TableCell>{formatMoney(sku.price)}</TableCell>
                        <TableCell>{sku.priceB != null ? formatMoney(sku.priceB) : "-"}</TableCell>
                        <TableCell>{sku.period}节</TableCell>
                        <TableCell>{sku.periodTemplates.length}</TableCell>
                        <TableCell className="text-xs space-y-0.5">
                          {sku.periodTemplates.length === 0 ? (
                            <span className="text-muted-foreground">未配置</span>
                          ) : sku.periodTemplates.map((t) => (
                            <div key={t.seqNo} className="flex items-center gap-1.5">
                              <span className="text-muted-foreground">#{t.seqNo}</span>
                              <Badge variant="outline" className="text-[10px] px-1.5">{renderSeasons(t.allowedSeasons)}</Badge>
                              <span>{t.periodHours}节</span>
                              <span className="text-muted-foreground">|</span>
                              <span>学费 {formatMoney(t.tuition)}</span>
                              <span className="text-muted-foreground">|</span>
                              <span>{t.textbookPrice === 0 ? "教材免" : `教材 ${formatMoney(t.textbookPrice)}`}</span>
                            </div>
                          ))}
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => openEdit(sku)}>编辑</Button>
                            <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive h-7 px-2"
                              onClick={() => handleDeleteSku(sku.id)}>删除</Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-center text-sm text-muted-foreground py-8">暂无规格，点击「新增规格」开始配置</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <SkuFormSheet
        course={course}
        sku={editingSku}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSaved={handleSaved}
      />
    </>
  );
}
