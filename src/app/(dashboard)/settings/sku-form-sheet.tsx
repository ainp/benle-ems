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
import { formatMoney } from "@/lib/money";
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
  /** 标准档学费（元，字符串） */
  tuition: string;
  /** 优惠档学费（元，字符串），空串 = 同标准档 */
  tuitionB: string;
  textbookGoodsId: string;
  /** 标准档教材金额（元） */
  textbookPrice: string;
  /** 优惠档教材金额（元），空串 = 同标准档 */
  textbookPriceB: string;
}

const ALL_SEASONS: SeasonCode[] = ["spring", "summer", "autumn", "winter"];

function emptyTemplate(seqNo: number): FormTemplate {
  return {
    seqNo,
    seasons: { spring: false, summer: false, autumn: false, winter: false },
    periodHours: "",
    tuition: "",
    tuitionB: "",
    textbookGoodsId: "",
    textbookPrice: "",
    textbookPriceB: "",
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
    tuition: row.tuition != null ? String(row.tuition / 100) : "",
    tuitionB: row.tuitionB != null ? String(row.tuitionB / 100) : "",
    textbookGoodsId: row.textbookGoodsId ?? "",
    textbookPrice: row.textbookPrice != null ? String(row.textbookPrice / 100) : "",
    textbookPriceB: row.textbookPriceB != null ? String(row.textbookPriceB / 100) : "",
  };
}

type Seasonality = "seasonal" | "rolling";

export function SkuFormSheet({ course, sku, open, onOpenChange, onSaved }: Props) {
  const [name, setName] = useState("");
  const [sort, setSort] = useState("0");
  const [price, setPrice] = useState("");
  const [priceB, setPriceB] = useState("");
  const [seasonality, setSeasonality] = useState<Seasonality>("seasonal");
  const [templates, setTemplates] = useState<FormTemplate[]>([]);
  const [textbooks, setTextbooks] = useState<TextbookOption[]>([]);
  const [availableCampusIds, setAvailableCampusIds] = useState<string[]>([]);
  const [isAnnualPlan, setIsAnnualPlan] = useState(false);
  const [renewalPolicyId, setRenewalPolicyId] = useState<string | null>(null);
  const [renewalPolicies, setRenewalPolicies] = useState<{ id: string; name: string; value: number; valueB: number | null }[]>([]);
  const [campusList, setCampusList] = useState<{ id: string; name: string; priceTier: number }[]>([]);
  const [saving, setSaving] = useState(false);
  const { mutate } = useMutation();

  useEffect(() => {
    if (!open) return;
    fetch("/api/goods?simple=true&categoryType=material").then((r) => r.json()).then((j) => {
      if (j.success) setTextbooks(j.data);
    });
    fetch("/api/campuses?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) setCampusList(j.data ?? []);
    });
    // 加载续费优惠政策列表（type=3 + businessType=renew + status=1，供续费档位下拉选）
    fetch("/api/discount-policies?status=1&businessType=renew&pageSize=100").then((r) => r.json()).then((j) => {
      if (j.success) {
        const list = (j.data as Array<{ id: string; name: string; type: number; value: number; valueB: number | null }>)
          .filter((p) => p.type === 3)
          .map((p) => ({ id: p.id, name: p.name, value: p.value, valueB: p.valueB }));
        setRenewalPolicies(list);
      }
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (sku) {
      setName(sku.name ?? "");
      setSort(String(sku.sort ?? 0));
      setPrice(sku.price != null ? String(sku.price / 100) : "");
      setPriceB(sku.priceB != null ? String(sku.priceB / 100) : "");
      setSeasonality((sku.seasonality === "rolling" ? "rolling" : "seasonal") as Seasonality);
      setAvailableCampusIds(sku.availableCampusIds ?? []);
      setIsAnnualPlan(sku.isAnnualPlan ?? false);
      setRenewalPolicyId(sku.renewalDiscountPolicyId ?? null);
      setTemplates(sku.periodTemplates.length > 0
        ? sku.periodTemplates.map(fromRow)
        : [emptyTemplate(1)]);
    } else {
      setName("");
      setSort("0");
      setPrice("");
      setPriceB("");
      setSeasonality("seasonal");
      setAvailableCampusIds([]);
      setIsAnnualPlan(false);
      setRenewalPolicyId(null);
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
    // rolling（不分季节滚动）模式默认 1 期足够，避免误增
    if (seasonality === "rolling" && templates.length >= 1) {
      if (!confirm("不分季节滚动模式建议只用 1 期。如果你确定要新增一期（如分多次缴费的招新优惠 SKU），点击确定继续。")) return;
    }
    setTemplates((prev) => [...prev, emptyTemplate(prev.length + 1)]);
  }
  function removeTemplate(idx: number) {
    setTemplates((prev) => prev.filter((_, i) => i !== idx).map((t, i) => ({ ...t, seqNo: i + 1 })));
  }

  // 顶层档位是否启用：标准档由 price 是否填决定；优惠档由 priceB 是否填决定
  const tierAEnabled = price.trim() !== "";
  const tierBEnabled = priceB.trim() !== "";

  // 汇总课时数与双档学费、教材金额（仅在该档启用时计算合计）
  const totalPeriod = templates.reduce((s, t) => s + (Number(t.periodHours) || 0), 0);
  const sumTuitionA = !tierAEnabled
    ? 0
    : templates.reduce((s, t) => s + (Number(t.tuition) || 0) * 100, 0);
  const sumTuitionB = !tierBEnabled
    ? 0
    : templates.reduce((s, t) => {
        const v = t.tuitionB.trim()
          ? Number(t.tuitionB)
          : t.tuition.trim() ? Number(t.tuition) : 0;
        return s + (Number.isFinite(v) ? v : 0) * 100;
      }, 0);
  const sumTextbookA = !tierAEnabled
    ? 0
    : templates.reduce((s, t) => s + (Number(t.textbookPrice) || 0) * 100, 0);
  const sumTextbookB = !tierBEnabled
    ? 0
    : templates.reduce((s, t) => {
        const v = t.textbookPriceB.trim()
          ? Number(t.textbookPriceB)
          : t.textbookPrice.trim() ? Number(t.textbookPrice) : 0;
        return s + (Number.isFinite(v) ? v : 0) * 100;
      }, 0);
  const priceAFen = tierAEnabled ? Math.round(Number(price) * 100) : 0;
  const priceBFen = tierBEnabled ? Math.round(Number(priceB) * 100) : 0;
  // 期合计 = 学费 + 教材；与 SKU 顶部双价对账
  const totalAFen = sumTuitionA + sumTextbookA;
  const totalBFen = sumTuitionB + sumTextbookB;
  const tierAMatch = !tierAEnabled || totalAFen === priceAFen;
  const tierBMatch = !tierBEnabled || totalBFen === priceBFen;

  async function handleSubmit() {
    if (!course) return;
    if (!tierAEnabled && !tierBEnabled) {
      toast.error("标准价 / 优惠价 至少需填一个，否则该规格任何校区都不可售");
      return;
    }
    if (templates.length === 0) { toast.error("至少需要 1 期"); return; }

    // 校验每期
    for (const [i, t] of templates.entries()) {
      if (seasonality === "seasonal") {
        const active = ALL_SEASONS.filter((s) => t.seasons[s]);
        if (active.length === 0) { toast.error(`第 ${i + 1} 期未选择任何季节`); return; }
      }
      const hours = Number(t.periodHours);
      if (!Number.isInteger(hours) || hours < 1) { toast.error(`第 ${i + 1} 期课时数必须为正整数`); return; }
      // 标准档启用时，每期标准档学费必填
      if (tierAEnabled) {
        if (!t.tuition.trim()) { toast.error(`第 ${i + 1} 期标准档学费必填（顶部已填标准价）`); return; }
        const tuition = Number(t.tuition);
        if (!Number.isFinite(tuition) || tuition < 0) { toast.error(`第 ${i + 1} 期标准档学费不合法`); return; }
      }
      if (t.tuitionB.trim()) {
        const tB = Number(t.tuitionB);
        if (!Number.isFinite(tB) || tB < 0) { toast.error(`第 ${i + 1} 期优惠档学费不合法`); return; }
      }
      // 优惠档启用时，期 tuition / tuitionB 至少一个必填（tuitionB 留空时 fallback tuition）
      if (tierBEnabled && !t.tuition.trim() && !t.tuitionB.trim()) {
        toast.error(`第 ${i + 1} 期至少填写「标准档学费」或「优惠档学费」之一（顶部已填优惠价）`);
        return;
      }
      if (t.textbookPrice.trim()) {
        const tbPrice = Number(t.textbookPrice);
        if (!Number.isFinite(tbPrice) || tbPrice < 0) { toast.error(`第 ${i + 1} 期教材金额不合法`); return; }
      }
      if (t.textbookPriceB.trim()) {
        const tbB = Number(t.textbookPriceB);
        if (!Number.isFinite(tbB) || tbB < 0) { toast.error(`第 ${i + 1} 期优惠档教材金额不合法`); return; }
      }
    }

    // 双档对账软提醒（不阻止保存）：期合计 ≠ 顶部规格双价时弹提示让用户核对
    if (tierAEnabled && !tierAMatch) {
      const ok = confirm(
        `标准档对账提示：期合计 ¥${(totalAFen / 100).toFixed(2)} ≠ 标准价 ¥${(priceAFen / 100).toFixed(2)}\n\n是否仍要保存？`,
      );
      if (!ok) return;
    } else if (tierBEnabled && !tierBMatch) {
      const ok = confirm(
        `优惠档对账提示：期合计 ¥${(totalBFen / 100).toFixed(2)} ≠ 优惠价 ¥${(priceBFen / 100).toFixed(2)}\n\n是否仍要保存？`,
      );
      if (!ok) return;
    }

    const sortNum = Math.max(0, Math.floor(Number(sort) || 0));
    const payload = {
      name: name.trim() || undefined,
      sort: sortNum,
      price: tierAEnabled ? priceAFen : null,
      priceB: tierBEnabled ? priceBFen : null,
      seasonality,
      isAnnualPlan,
      renewalDiscountPolicyId: renewalPolicyId,
      availableCampusIds: availableCampusIds.length > 0 ? availableCampusIds : null,
      periodTemplates: templates.map((t, i) => ({
        seqNo: i + 1,
        allowedSeasons: seasonality === "rolling" ? [] : ALL_SEASONS.filter((s) => t.seasons[s]),
        periodHours: Number(t.periodHours),
        // 标准档未启用时 tuition/textbookPrice 写 null
        tuition: tierAEnabled && t.tuition.trim() ? Math.round(Number(t.tuition) * 100) : null,
        tuitionB: t.tuitionB.trim() ? Math.round(Number(t.tuitionB) * 100) : null,
        textbookGoodsId: t.textbookGoodsId || null,
        textbookPrice: tierAEnabled && t.textbookPrice.trim() ? Math.round(Number(t.textbookPrice) * 100) : null,
        textbookPriceB: t.textbookPriceB.trim() ? Math.round(Number(t.textbookPriceB) * 100) : null,
      })),
    };

    setSaving(true);
    try {
      const url = sku
        ? `/api/skus/${sku.id}`
        : `/api/courses/${course.id}/skus`;
      const method = sku ? "PUT" : "POST";
      const result = await mutate(url, method, payload);
      if (!result) return;
      toast.success(sku ? "规格已更新" : "规格已创建");
      onOpenChange(false);
      onSaved();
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
          <div className="grid grid-cols-4 gap-3">
            <div className="space-y-1.5">
              <label className="text-sm text-muted-foreground">规格名称</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如 1.1 / 招新优惠 / 体验课" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-muted-foreground">排序（从 0 开始）</label>
              <Input type="number" min={0} value={sort} onChange={(e) => setSort(e.target.value)} placeholder="0" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-muted-foreground">标准价（元，标准档校区实付）</label>
              <Input
                type="number"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="留空表示标准档校区不销售"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-muted-foreground">优惠价（元，优惠档校区实付）</label>
              <Input
                type="number"
                value={priceB}
                onChange={(e) => setPriceB(e.target.value)}
                placeholder="留空表示优惠档校区不销售"
              />
            </div>
          </div>
          {!tierAEnabled && !tierBEnabled && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              ⚠ 「标准价」「优惠价」至少需填一个，否则该规格任何校区都不可售。
            </div>
          )}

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

          <label className="flex items-start gap-2 rounded-md border p-3 text-sm cursor-pointer">
            <Checkbox
              checked={isAnnualPlan}
              onCheckedChange={(v) => setIsAnnualPlan(v === true)}
              className="mt-0.5"
            />
            <div className="space-y-0.5">
              <div className="font-medium">标记为招新优惠 SKU</div>
              <div className="text-xs text-muted-foreground">
                勾选后，该规格可享受「仅招新优惠」类政策（如总经理优惠 / 教师子女 / 大客户优惠等）。
              </div>
            </div>
          </label>

          <div className="rounded-md border p-3 text-sm space-y-2">
            <label className="flex items-start gap-2 cursor-pointer">
              <Checkbox
                checked={renewalPolicyId != null}
                onCheckedChange={(v) => setRenewalPolicyId(v === true ? (renewalPolicies[0]?.id ?? null) : null)}
                className="mt-0.5"
                disabled={renewalPolicies.length === 0}
              />
              <div className="space-y-0.5">
                <div className="font-medium">标记为续费优惠 SKU</div>
                <div className="text-xs text-muted-foreground">
                  续费业务订单加入该规格时，自动套用所选「续费优惠档位」（销售不可改）。与「招新优惠 SKU」不互斥。
                </div>
              </div>
            </label>
            {renewalPolicies.length === 0 && (
              <p className="text-xs text-amber-600 ml-6">
                ⚠️ 当前无可用的续费优惠政策。请先到「系统设置 → 优惠政策 → 续费政策」新建至少 1 条续费档位。
              </p>
            )}
            {renewalPolicyId != null && renewalPolicies.length > 0 && (
              <div className="ml-6 space-y-1">
                <label className="text-xs font-medium">关联续费优惠档位 *</label>
                <Select value={renewalPolicyId} onValueChange={(v) => setRenewalPolicyId(v)}>
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="请选择续费优惠档位" />
                  </SelectTrigger>
                  <SelectContent>
                    {renewalPolicies.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}（标准档减免 {formatMoney(p.value)}{p.valueB != null ? ` / 优惠档 ${formatMoney(p.valueB)}` : ""}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {/* 期模板列表 */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">期模板（共 {templates.length} 期）</p>
              <Button size="sm" variant="outline" onClick={addTemplate}>
                <Plus className="h-3 w-3 mr-1" />新增期
              </Button>
            </div>

            {/* 双档对账提示 */}
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs space-y-1">
              <div className="text-muted-foreground">SKU 总课时 = 各期之和：<strong className="text-foreground">{totalPeriod}</strong> 节</div>
              {/* 标准档行 */}
              <div className={cn("flex items-center gap-1 flex-wrap",
                tierAEnabled ? (tierAMatch ? "text-green-700" : "text-amber-700") : "text-muted-foreground"
              )}>
                <span>标准档：</span>
                {tierAEnabled ? (
                  <>
                    <span>期合计 <strong>¥{(totalAFen / 100).toFixed(2)}</strong></span>
                    <span>·</span>
                    <span>规格标准价 <strong>¥{(priceAFen / 100).toFixed(2)}</strong></span>
                    <span>{tierAMatch ? "✓ 对齐" : "⚠ 不一致（可保存，建议核对）"}</span>
                  </>
                ) : (
                  <span>顶部「标准价」留空 → 标准档校区不销售此规格</span>
                )}
              </div>
              {/* 优惠档行 */}
              <div className={cn("flex items-center gap-1 flex-wrap",
                tierBEnabled ? (tierBMatch ? "text-green-700" : "text-amber-700") : "text-muted-foreground"
              )}>
                <span>优惠档：</span>
                {tierBEnabled ? (
                  <>
                    <span>期合计 <strong>¥{(totalBFen / 100).toFixed(2)}</strong></span>
                    <span>·</span>
                    <span>规格优惠价 <strong>¥{(priceBFen / 100).toFixed(2)}</strong></span>
                    <span>{tierBMatch ? "✓ 对齐" : "⚠ 不一致（可保存，建议核对）"}</span>
                  </>
                ) : (
                  <span>顶部「优惠价」留空 → 优惠档校区不销售此规格</span>
                )}
              </div>
            </div>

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

                  {/* 课时 / 学费(标准档/优惠档) */}
                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">课时数 *</label>
                      <Input type="number" value={t.periodHours}
                        onChange={(e) => updateTemplate(idx, { periodHours: e.target.value })}
                        placeholder="30" />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">学费 标准档（元）{tierAEnabled ? "*" : ""}</label>
                      <Input type="number"
                        value={tierAEnabled ? t.tuition : ""}
                        onChange={(e) => updateTemplate(idx, { tuition: e.target.value })}
                        placeholder={tierAEnabled ? "0.00" : "标准档校区不销售"}
                        disabled={!tierAEnabled} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">学费 优惠档（元）</label>
                      <Input type="number"
                        value={tierBEnabled ? t.tuitionB : ""}
                        onChange={(e) => updateTemplate(idx, { tuitionB: e.target.value })}
                        placeholder={tierBEnabled ? "留空同标准档" : "优惠档校区不销售"}
                        disabled={!tierBEnabled} />
                    </div>
                  </div>

                  {/* 教材：商品 / 金额(标准档/优惠档) */}
                  <div className="grid grid-cols-3 gap-3">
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
                      <label className="text-xs text-muted-foreground">教材金额 标准档（元，0=免）</label>
                      <Input type="number"
                        value={tierAEnabled ? t.textbookPrice : ""}
                        onChange={(e) => updateTemplate(idx, { textbookPrice: e.target.value })}
                        placeholder={tierAEnabled ? "0.00" : "标准档校区不销售"}
                        disabled={!tierAEnabled} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">教材金额 优惠档（元）</label>
                      <Input type="number"
                        value={tierBEnabled ? t.textbookPriceB : ""}
                        onChange={(e) => updateTemplate(idx, { textbookPriceB: e.target.value })}
                        placeholder={tierBEnabled ? "留空同标准档" : "优惠档校区不销售"}
                        disabled={!tierBEnabled} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 可售校区白名单（精准粒度，可选） */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">可售校区（可选）</p>
              <span className="text-xs text-muted-foreground">
                {availableCampusIds.length === 0 ? "默认按价格档位推导" : `已选 ${availableCampusIds.length} 个`}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              留空（默认）：按上方「标准价/优惠价」自动推导可售校区。
              选定校区：仅这些校区可售，与价格档位 <strong>取交集</strong>（即所选校区还需当前档位有价）。
            </p>
            <div className="grid grid-cols-3 gap-2 rounded-md border p-3 max-h-48 overflow-y-auto">
              {campusList.length === 0 ? (
                <span className="text-xs text-muted-foreground col-span-3">加载中...</span>
              ) : (
                campusList.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox
                      checked={availableCampusIds.includes(c.id)}
                      onCheckedChange={(checked) => {
                        setAvailableCampusIds((prev) =>
                          checked ? [...prev, c.id] : prev.filter((id) => id !== c.id),
                        );
                      }}
                    />
                    <span>{c.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {c.priceTier === 2 ? "（优惠档）" : "（标准档）"}
                    </span>
                  </label>
                ))
              )}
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
