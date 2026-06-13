"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Callout } from "@/components/ui/callout";
import { formatMoney } from "@/lib/money";
import { seasonLabels, type OrderPeriodRow, type OrderItemRow, type SeasonCode } from "./types";

interface Props {
  item: OrderItemRow;
  onUpdatePeriod: (skuId: string, seqNo: number, patch: Partial<Pick<OrderPeriodRow, "season" | "seasonYear">>) => void;
  /** 多期 seasonal SKU：起点变更（重新生成所有期）；单期 SKU 不传 */
  onUpdateStartPoint?: (skuId: string, patch: { startSeason?: SeasonCode; startSeasonYear?: number }) => void;
}

export function OrderItemPeriodsEditor({ item, onUpdatePeriod, onUpdateStartPoint }: Props) {
  if (item.periods.length === 0) return null;
  const isRolling = item.seasonality === "rolling";

  // 提取该 SKU 涉及的"年内季节序列"（用 periods.allowedSeasons 并集，按 春→暑→秋→寒 顺序）
  const ALL_ORDER: SeasonCode[] = ["spring", "summer", "autumn", "winter"];
  const usedSeasonsSet = new Set<SeasonCode>();
  for (const p of item.periods) for (const s of p.allowedSeasons) usedSeasonsSet.add(s);
  const orderedSeasons = ALL_ORDER.filter((s) => usedSeasonsSet.has(s));
  // 多期 seasonal SKU：用起点选择器；单期或 rolling 不用
  const isMultiSeasonal = !isRolling && orderedSeasons.length >= 2;

  // 起点：优先取 item.startSeason/startSeasonYear；fallback 取第一期
  const startSeason = item.startSeason ?? item.periods[0]?.season ?? null;
  const startYear = item.startSeasonYear ?? item.periods[0]?.seasonYear ?? null;

  return (
    <div className="mt-2 border-t pt-2 space-y-2">
      {/* 多期 seasonal：起点选择器 */}
      {isMultiSeasonal && onUpdateStartPoint && (
        <Callout tone="info" className="px-3 py-2 space-y-2">
          <p className="text-xs">
            <strong>选择起点</strong>：从哪个季节、哪学年开始？后面 {item.periods.length} 期会按规格自动顺延（季节/学年/学费）。
          </p>
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="text-muted-foreground">起点季节</span>
              <Select
                value={startSeason ?? ""}
                onValueChange={(v) => onUpdateStartPoint(item.skuId, { startSeason: v as SeasonCode })}
              >
                <SelectTrigger className="h-7 w-24"><SelectValue placeholder="请选择" /></SelectTrigger>
                <SelectContent>
                  {orderedSeasons.map((s) => (
                    <SelectItem key={s} value={s}>{seasonLabels[s]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-muted-foreground">起点学年</span>
              <Input
                type="number"
                className="h-7 w-24 text-xs"
                value={startYear ?? ""}
                onChange={(e) => {
                  const y = parseInt(e.target.value, 10);
                  if (!Number.isNaN(y)) onUpdateStartPoint(item.skuId, { startSeasonYear: y });
                }}
              />
            </label>
          </div>
        </Callout>
      )}

      <p className="text-xs text-muted-foreground">
        {isRolling
          ? "课时池（按节滚动消课，可任意班级使用；签合同时按合规自动拆分为多份）"
          : isMultiSeasonal
            ? "期明细（季节/学年/学费由起点自动推理；订单创建并支付后可在订单详情页选班）"
            : "期明细（请为每期选择季节/学年；订单创建并支付后可在订单详情页选班）"}
      </p>
      {item.periods.map((p) => (
        <div key={p.seqNo} className="grid grid-cols-12 gap-2 items-center text-xs">
          <div className="col-span-1">
            {isRolling ? (
              <Badge variant="secondary" className="text-[10px] px-1.5 font-normal">汇总</Badge>
            ) : (
              <Badge variant="outline" className="text-[10px] px-1.5">#{p.seqNo}</Badge>
            )}
          </div>
          {isRolling ? (
            <div className="col-span-5 text-muted-foreground text-[11px]">
              共 <strong className="text-foreground">{p.periodHours}</strong> 节课时
            </div>
          ) : isMultiSeasonal ? (
            <div className="col-span-5 flex items-center gap-2 text-[11px]">
              <Badge variant="secondary" className="text-[10px] px-1.5 font-normal">
                {p.season ? seasonLabels[p.season] : "—"} / {p.seasonYear ?? "—"}
              </Badge>
            </div>
          ) : (
            <>
              <div className="col-span-3">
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
          <div className="col-span-6 text-right text-muted-foreground whitespace-nowrap">
            {p.periodHours}节 · 学费 {formatMoney(p.tuition)} · {p.textbookPrice === 0 ? "教材 免单" : `教材 ${formatMoney(p.textbookPrice)}`}
          </div>
        </div>
      ))}
    </div>
  );
}
