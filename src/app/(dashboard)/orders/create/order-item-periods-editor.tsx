"use client";

import { useEffect, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/money";
import { seasonLabels, type OrderPeriodRow, type OrderItemRow, type SeasonCode } from "./types";

interface ClassOption {
  id: string;
  no: string;
  name: string;
  season: string | null;
  seasonYear: number | null;
}

interface Props {
  item: OrderItemRow;
  onUpdatePeriod: (skuId: string, seqNo: number, patch: Partial<Pick<OrderPeriodRow, "season" | "seasonYear" | "classId">>) => void;
}

export function OrderItemPeriodsEditor({ item, onUpdatePeriod }: Props) {
  const [classesBySeason, setClassesBySeason] = useState<Record<string, ClassOption[]>>({});

  // 按 (courseId, season, seasonYear) 查班级，做本地缓存
  useEffect(() => {
    const keysNeeded = Array.from(new Set(item.periods.map((p) => `${p.season}_${p.seasonYear}`)));
    for (const key of keysNeeded) {
      if (classesBySeason[key]) continue;
      const [season, yearStr] = key.split("_");
      const params = new URLSearchParams({
        courseId: item.courseId,
        season,
        seasonYear: yearStr,
        simple: "true",
      });
      fetch(`/api/classes?${params.toString()}`).then((r) => r.json()).then((j) => {
        if (j.success) {
          setClassesBySeason((prev) => ({ ...prev, [key]: j.data ?? [] }));
        }
      }).catch(() => {
        setClassesBySeason((prev) => ({ ...prev, [key]: [] }));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.periods.map((p) => `${p.season}_${p.seasonYear}`).join(","), item.courseId]);

  if (item.periods.length === 0) return null;
  const isRolling = item.seasonality === "rolling";

  return (
    <div className="mt-2 border-t pt-2 space-y-2">
      <p className="text-xs text-muted-foreground">
        {isRolling ? "期明细（不分季节，按期计费 + 按期消课）" : "期明细（请为每期选择季节/学年/班级）"}
      </p>
      {item.periods.map((p) => {
        const key = `${p.season}_${p.seasonYear}`;
        const classes = classesBySeason[key] ?? [];
        return (
          <div key={p.seqNo} className="grid grid-cols-12 gap-2 items-center text-xs">
            <div className="col-span-1">
              <Badge variant="outline" className="text-[10px] px-1.5">#{p.seqNo}</Badge>
            </div>
            {isRolling ? (
              <div className="col-span-4 text-muted-foreground text-[11px]">
                第 {p.seqNo} 期（不分季节）
              </div>
            ) : (
              <>
                <div className="col-span-2">
                  <Select
                    value={p.season ?? ""}
                    onValueChange={(v) => onUpdatePeriod(item.skuId, p.seqNo, { season: v as SeasonCode })}
                  >
                    <SelectTrigger className="h-7"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {p.allowedSeasons.map((s) => (
                        <SelectItem key={s} value={s}>{seasonLabels[s]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input
                    type="number"
                    className="h-7 text-xs"
                    value={p.seasonYear ?? ""}
                    onChange={(e) => {
                      const y = parseInt(e.target.value, 10);
                      if (!Number.isNaN(y)) onUpdatePeriod(item.skuId, p.seqNo, { seasonYear: y });
                    }}
                  />
                </div>
              </>
            )}
            <div className="col-span-4">
              <Select
                value={p.classId ?? "none"}
                onValueChange={(v) => onUpdatePeriod(item.skuId, p.seqNo, { classId: v === "none" ? null : v })}
              >
                <SelectTrigger className="h-7"><SelectValue placeholder="暂不排班" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">暂不排班</SelectItem>
                  {classes.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">{isRolling ? "暂无班级" : "该季节暂无匹配班级"}</div>
                  ) : classes.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.no} · {c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-3 text-right text-muted-foreground">
              {p.periodHours}节 · 学费 {formatMoney(p.tuition)} · {p.textbookPrice === 0 ? "教材免" : `教材 ${formatMoney(p.textbookPrice)}`}
            </div>
          </div>
        );
      })}
    </div>
  );
}
