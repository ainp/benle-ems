"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";

interface MissingSku {
  id: string;
  name: string | null;
  period: number;
  courseId: string;
  courseName: string;
  categoryName: string | null;
  missingTuitionBPeriods: number[];
  missingTextbookPriceBPeriods: number[];
}

/** 检测并提示哪些 SKU 期模板未配置优惠档（tuitionB / textbookPriceB） */
export function MissingTierBBanner() {
  const [data, setData] = useState<MissingSku[] | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    fetch("/api/skus/missing-tier-b", { credentials: "include" })
      .then((r) => r.json())
      .then((j) => { if (j.success) setData(j.data); })
      .catch(() => {});
  }, []);

  if (!data || data.length === 0) return null;

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
      <div className="flex items-start gap-2 text-amber-800">
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
        <div className="flex-1">
          <div className="font-medium">
            检测到 {data.length} 个规格未完整配置优惠档价格
          </div>
          <div className="text-xs mt-1">
            优惠档校区（如斗门井岸校区）下单时，未配置优惠档的期会临时使用<strong>标准档</strong>金额，可能与实际收款不符。请进入课程管理 → 编辑对应 SKU 的「规格」补填优惠档学费/教材金额。
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-amber-800 hover:bg-amber-100"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? (<><ChevronUp className="h-3 w-3 mr-1" />收起</>) : (<><ChevronDown className="h-3 w-3 mr-1" />展开列表</>)}
        </Button>
      </div>
      {expanded && (
        <div className="mt-3 ml-6 space-y-1.5 text-xs text-amber-900 max-h-60 overflow-y-auto">
          {data.map((s) => (
            <div key={s.id} className="border-b border-amber-200 pb-1.5">
              <div>
                <strong>{s.courseName}</strong>
                {s.categoryName && <span className="text-amber-700">（{s.categoryName}）</span>}
                {" → "}
                <span>{s.name ?? `${s.period}课时包`}</span>
              </div>
              <div className="text-amber-700">
                {s.missingTuitionBPeriods.length > 0 && (
                  <span>缺优惠档学费的期：{s.missingTuitionBPeriods.join(", ")}</span>
                )}
                {s.missingTuitionBPeriods.length > 0 && s.missingTextbookPriceBPeriods.length > 0 && " · "}
                {s.missingTextbookPriceBPeriods.length > 0 && (
                  <span>缺优惠档教材金额的期：{s.missingTextbookPriceBPeriods.join(", ")}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
