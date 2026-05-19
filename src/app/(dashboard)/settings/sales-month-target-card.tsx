"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * 销售月目标配置卡（仅 super_admin 可改）。
 *
 * 关联：销售首页 `/home/sales` 业绩进度环的目标值；SystemConfig key=`sales_month_target.default`。
 * 个人维度覆盖通过 PATCH scope=user 走（暂不在 UI 暴露，沿用 SystemConfig 三级 fallback）。
 */
export function SalesMonthTargetCard() {
  const [yuan, setYuan] = useState<number | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    fetch("/api/admin/system-configs/sales-month-target")
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setYuan(j.data.yuan);
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleSave() {
    if (editing === null) return;
    const parsed = parseInt(editing || "0", 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      const { toast } = await import("sonner");
      toast.error("月目标必须是 ≥ 0 的整数（元）");
      return;
    }
    setSaving(true);
    const res = await fetch("/api/admin/system-configs/sales-month-target", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "default", cents: parsed * 100 }),
    });
    const json = await res.json();
    const { toast } = await import("sonner");
    if (json.success) {
      setYuan(parsed);
      setEditing(null);
      toast.success(`销售月目标已更新为 ¥${parsed.toLocaleString()}`);
    } else {
      toast.error(json.error?.message || "更新失败（仅 super_admin 可调）");
    }
    setSaving(false);
  }

  return (
    <div className="shrink-0 rounded-md border bg-muted/30 p-3">
      <div className="flex items-center gap-4 flex-wrap">
        <span className="text-sm font-medium">销售月目标（默认）：</span>
        <label className="flex items-center gap-2 text-sm">
          ¥
          <Input
            type="number"
            min={0}
            className="w-32 h-8"
            value={editing ?? yuan ?? ""}
            onChange={(e) => setEditing(e.target.value)}
            placeholder="加载中..."
          />
          元
        </label>
        {editing !== null && (
          <Button size="sm" disabled={saving} onClick={handleSave}>
            {saving ? "保存中..." : "保存"}
          </Button>
        )}
        {editing !== null && (
          <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>取消</Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground mt-1">
        仅 super_admin 可改；销售首页业绩进度环以此为分母；个人覆盖需通过 API（scope=user，暂未提供 UI）
      </p>
    </div>
  );
}
