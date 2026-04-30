"use client";

import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trash2, Plus } from "lucide-react";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { CourseRow, CourseSkuRow, PeriodTemplateRow, SeasonCode } from "./settings-types";
import { seasonLabels } from "./settings-types";

interface TextbookOption { id: string; name: string; price: number }

interface Props {
  course: CourseRow | null;
  sku: CourseSkuRow | null; // null = 新建
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

// 前端表单内的期模板（允许 textbookGoodsId 为 "" / null / 具体 id）
interface FormTemplate {
  seqNo: number;
  seasons: Record<SeasonCode, boolean>;
  periodHours: string;
  tuition: string;
  textbookGoodsId: string;
  textbookPrice: string;
}

const ALL_SEASONS: SeasonCode[] = ["spring", "summer", "autumn", "winter"];

function emptyTemplate(seqNo: number): FormTemplate {
  return {
    seqNo,
    seasons: { spring: false, summer: false, autumn: false, winter: false },
    periodHours: "",
    tuition: "",
    textbookGoodsId: "",
    textbookPrice: "0",
  };
}

function fromRow(row: PeriodTemplateRow): FormTemplate {
  const active = row.allowedSeasons.split(",").filter(Boolean) as SeasonCode[];
  return {
    seqNo: row.seqNo,
    seasons: {
      spring: active.includes("spring"),
      summer: active.includes("summer"),
      autumn: active.includes("autumn"),
      winter: active.includes("winter"),
    },
    periodHours: String(row.periodHours),
    tuition: String(row.tuition / 100),
    textbookGoodsId: row.textbookGoodsId ?? "",
    textbookPrice: String((row.textbookPrice ?? 0) / 100),
  };
}

type Seasonality = "seasonal" | "rolling";

export function SkuFormSheet({ course, sku, open, onOpenChange, onSaved }: Props) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [priceB, setPriceB] = useState("");
  const [seasonality, setSeasonality] = useState<Seasonality>("seasonal");
  const [templates, setTemplates] = useState<FormTemplate[]>([]);
  const [textbooks, setTextbooks] = useState<TextbookOption[]>([]);
  const [saving, setSaving] = useState(false);
  const { mutate } = useMutation();

  useEffect(() => {
    if (!open) return;
    fetch("/api/goods?simple=true&categoryType=material").then((r) => r.json()).then((j) => {
      if (j.success) setTextbooks(j.data);
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (sku) {
      setName(sku.name ?? "");
      setPrice(String(sku.price / 100));
      setPriceB(sku.priceB != null ? String(sku.priceB / 100) : "");
      setSeasonality((sku.seasonality === "rolling" ? "rolling" : "seasonal") as Seasonality);
      setTemplates(sku.periodTemplates.length > 0
        ? sku.periodTemplates.map(fromRow)
        : [emptyTemplate(1)]);
    } else {
      setName("");
      setPrice("");
      setPriceB("");
      setSeasonality("seasonal");
      setTemplates([emptyTemplate(1)]);
    }
  }, [sku, open]);

  function updateTemplate(idx: number, patch: Partial<FormTemplate>) {
    setTemplates((prev) => prev.map((t, i) => i === idx ? { ...t, ...patch } : t));
  }
  function toggleSeason(idx: number, s: SeasonCode) {
    setTemplates((prev) => prev.map((t, i) => i === idx
      ? { ...t, seasons: { ...t.seasons, [s]: !t.seasons[s] } }
      : t));
  }
  function addTemplate() {
    setTemplates((prev) => [...prev, emptyTemplate(prev.length + 1)]);
  }
  function removeTemplate(idx: number) {
    setTemplates((prev) => prev.filter((_, i) => i !== idx).map((t, i) => ({ ...t, seqNo: i + 1 })));
  }

  // 汇总课时总数
  const totalPeriod = templates.reduce((s, t) => s + (Number(t.periodHours) || 0), 0);
  const totalTuition = templates.reduce((s, t) => s + (Number(t.tuition) || 0) * 100, 0);

  async function handleSubmit() {
    if (!course) return;
    if (!price.trim()) { toast.error("请填写标准价"); return; }
    if (templates.length === 0) { toast.error("至少需要 1 期"); return; }

    // 校验每期
    for (const [i, t] of templates.entries()) {
      if (seasonality === "seasonal") {
        const active = ALL_SEASONS.filter((s) => t.seasons[s]);
        if (active.length === 0) { toast.error(`第 ${i + 1} 期未选择任何季节`); return; }
      }
      const hours = Number(t.periodHours);
      if (!Number.isInteger(hours) || hours < 1) { toast.error(`第 ${i + 1} 期课时数必须为正整数`); return; }
      const tuition = Number(t.tuition);
      if (!Number.isFinite(tuition) || tuition < 0) { toast.error(`第 ${i + 1} 期学费不合法`); return; }
      const tbPrice = Number(t.textbookPrice);
      if (!Number.isFinite(tbPrice) || tbPrice < 0) { toast.error(`第 ${i + 1} 期教材金额不合法`); return; }
    }

    const payload = {
      name: name.trim() || undefined,
      price: Math.round(Number(price) * 100),
      priceB: priceB.trim() ? Math.round(Number(priceB) * 100) : undefined,
      seasonality,
      periodTemplates: templates.map((t, i) => ({
        seqNo: i + 1,
        allowedSeasons: seasonality === "rolling" ? [] : ALL_SEASONS.filter((s) => t.seasons[s]),
        periodHours: Number(t.periodHours),
        tuition: Math.round(Number(t.tuition) * 100),
        textbookGoodsId: t.textbookGoodsId || null,
        textbookPrice: Math.round(Number(t.textbookPrice) * 100),
      })),
    };

    setSaving(true);
    try {
      const url = sku
        ? `/api/skus/${sku.id}`
        : `/api/courses/${course.id}/skus`;
      const method = sku ? "PUT" : "POST";
      const result = await mutate(url, method, payload);
      if (result) {
        toast.success(sku ? "规格已更新" : "规格已创建");
        onOpenChange(false);
        onSaved();
      } else {
        toast.error(sku ? "更新失败" : "创建失败");
      }
    } finally {
      setSaving(false);
    }
  }

  if (!course) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent widthClass="max-w-4xl">
        <SheetHeader>
          <SheetTitle>{sku ? "编辑规格" : "新增规格"} — {course.name}</SheetTitle>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-6">
          {/* 基础信息 */}
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5 col-span-1">
              <label className="text-sm text-muted-foreground">规格名称</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如 1.1 / 年报 / 体验课" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-muted-foreground">标准价（元）*</label>
              <Input type="number" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-muted-foreground">优惠价（元）</label>
              <Input type="number" value={priceB} onChange={(e) => setPriceB(e.target.value)} placeholder="留空同标准价" />
            </div>
          </div>

          {/* 季节性切换 */}
          <div className="space-y-1.5">
            <label className="text-sm text-muted-foreground">课程类型</label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setSeasonality("seasonal")}
                className={cn(
                  "flex-1 rounded-md border p-3 text-left text-sm",
                  seasonality === "seasonal" ? "border-primary bg-primary/5" : "",
                )}
              >
                <div className="font-medium">分季节（春 / 暑 / 秋 / 寒）</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  每期绑定季节，按学年管理（如春秋班、寒假班）
                </div>
              </button>
              <button
                type="button"
                onClick={() => setSeasonality("rolling")}
                className={cn(
                  "flex-1 rounded-md border p-3 text-left text-sm",
                  seasonality === "rolling" ? "border-primary bg-primary/5" : "",
                )}
              >
                <div className="font-medium">不分季节（滚动）</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  期次仅作计费/消课单位，可任意时间开课（如四期 160 课时）
                </div>
              </button>
            </div>
          </div>

          {/* 期模板列表 */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">期模板（共 {templates.length} 期）</p>
              <Button size="sm" variant="outline" onClick={addTemplate}>
                <Plus className="h-3 w-3 mr-1" />新增期
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              SKU 总课时 = 各期之和：<strong>{totalPeriod}</strong> 节；期学费之和：<strong>¥{(totalTuition / 100).toFixed(2)}</strong>（仅供参考，实收按规格标准/优惠价）
            </p>

            <div className="space-y-3">
              {templates.map((t, idx) => (
                <div key={idx} className="rounded-md border p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">第 {idx + 1} 期</span>
                    {templates.length > 1 && (
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" onClick={() => removeTemplate(idx)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>

                  {seasonality === "seasonal" && (
                    <div>
                      <label className="text-xs text-muted-foreground block mb-1.5">允许季节（多选）</label>
                      <div className="flex gap-4">
                        {ALL_SEASONS.map((s) => (
                          <label key={s} className="flex items-center gap-1.5 text-sm cursor-pointer">
                            <Checkbox
                              checked={t.seasons[s]}
                              onCheckedChange={() => toggleSeason(idx, s)}
                            />
                            <span>{seasonLabels[s]}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-4 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">课时数 *</label>
                      <Input type="number" value={t.periodHours}
                        onChange={(e) => updateTemplate(idx, { periodHours: e.target.value })}
                        placeholder="30" />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">学费（元）*</label>
                      <Input type="number" value={t.tuition}
                        onChange={(e) => updateTemplate(idx, { tuition: e.target.value })}
                        placeholder="0.00" />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">教材商品</label>
                      <Select
                        value={t.textbookGoodsId || "none"}
                        onValueChange={(v) => updateTemplate(idx, { textbookGoodsId: v === "none" ? "" : v })}
                      >
                        <SelectTrigger><SelectValue placeholder="不绑定" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">不绑定</SelectItem>
                          {textbooks.map((g) => (
                            <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <label className={cn("text-xs text-muted-foreground", Number(t.textbookPrice) === 0 && "font-medium")}>
                        教材金额（元，0=免）
                      </label>
                      <Input type="number" value={t.textbookPrice}
                        onChange={(e) => updateTemplate(idx, { textbookPrice: e.target.value })}
                        placeholder="0.00" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        <SheetFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={saving}>{saving ? "保存中..." : sku ? "保存修改" : "创建规格"}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
