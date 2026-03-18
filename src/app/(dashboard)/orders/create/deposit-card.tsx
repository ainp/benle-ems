"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";
import { formatMoney } from "@/lib/money";
import { DepositRow } from "./types";

interface DepositCardProps {
  availableDeposits: DepositRow[];
  selectedDepositIds: string[];
  selectedDepositTotal: number;
  onToggleDeposit: (depositId: string) => void;
}

// 定金抵扣卡片
export function DepositCard({
  availableDeposits,
  selectedDepositIds,
  selectedDepositTotal,
  onToggleDeposit,
}: DepositCardProps) {
  if (availableDeposits.length === 0) return null;

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">定金抵扣</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {availableDeposits.map((d) => (
          <label key={d.id} className="flex items-center gap-3 rounded-md bg-muted/50 px-3 py-2 cursor-pointer">
            <Checkbox
              checked={selectedDepositIds.includes(d.id)}
              onCheckedChange={() => onToggleDeposit(d.id)}
            />
            <div className="flex-1">
              <p className="text-sm font-medium">{formatMoney(d.amount)}</p>
              <p className="text-xs text-muted-foreground">
                {d.remark || "定金"} · {new Date(d.createdAt).toLocaleDateString("zh-CN")}
              </p>
            </div>
          </label>
        ))}
        {selectedDepositIds.length > 0 && (
          <>
            <Separator />
            <div className="flex justify-between text-sm font-medium">
              <span>抵扣总额</span>
              <span className="text-green-600">-{formatMoney(selectedDepositTotal)}</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
