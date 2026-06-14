"use client";
import { Tags } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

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
    if (!result) return;
    toast.success("规格已删除");
    setSkus((prev) => prev.filter((s) => s.id !== skuId));
    onSkuChange();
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
              <div className="rounded-lg border max-h-[60vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16">排序</TableHead>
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
                    {skus.map((sku) => {
                      const hasA = sku.price != null;
                      const hasB = sku.priceB != null;
                      const tierBadge = hasA && hasB ? null : hasA ? "仅标准档" : hasB ? "仅优惠档" : null;
                      return (
                      <TableRow key={sku.id}>
                        <TableCell className="text-muted-foreground">{sku.sort ?? 0}</TableCell>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{sku.name || `${sku.period}课时包`}</span>
                            {tierBadge && (
                              <Badge variant="secondary" className="text-[10px] px-1.5 font-normal">{tierBadge}</Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {hasA
                            ? formatMoney(sku.price as number)
                            : <span className="text-xs italic text-muted-foreground">不销售</span>}
                        </TableCell>
                        <TableCell>
                          {hasB
                            ? formatMoney(sku.priceB as number)
                            : <span className="text-xs italic text-muted-foreground">不销售</span>}
                        </TableCell>
                        <TableCell>{sku.period}节</TableCell>
                        <TableCell>{sku.periodTemplates.length}</TableCell>
                        <TableCell className="text-xs space-y-0.5">
                          {sku.periodTemplates.length === 0 ? (
                            <span className="text-muted-foreground">未配置</span>
                          ) : sku.periodTemplates.map((t) => {
                            // 期配置紧凑显示：双档/仅标准档显示 tuition；仅优惠档显示 tuitionB（fallback）
                            const showTuition = hasA ? t.tuition : (t.tuitionB ?? t.tuition);
                            const showTextbook = hasA ? t.textbookPrice : (t.textbookPriceB ?? t.textbookPrice);
                            return (
                              <div key={t.seqNo} className="flex items-center gap-1.5">
                                <span className="text-muted-foreground">#{t.seqNo}</span>
                                <Badge variant="outline" className="text-[10px] px-1.5">{renderSeasons(t.allowedSeasons)}</Badge>
                                <span>{t.periodHours}节</span>
                                <span className="text-muted-foreground">|</span>
                                <span>学费 {showTuition != null ? formatMoney(showTuition) : <span className="italic text-muted-foreground">不销售</span>}</span>
                                <span className="text-muted-foreground">|</span>
                                <span>{showTextbook == null || showTextbook === 0 ? "教材 免单" : `教材 ${formatMoney(showTextbook)}`}</span>
                              </div>
                            );
                          })}
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => openEdit(sku)}>编辑</Button>
                            <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive h-7 px-2"
                              onClick={() => handleDeleteSku(sku.id)}>删除</Button>
                          </div>
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <EmptyState size="sm" icon={Tags} title="暂无规格" description="点击「新增规格」开始配置" />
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
