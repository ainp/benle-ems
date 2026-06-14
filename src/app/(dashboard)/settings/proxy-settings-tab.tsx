"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Loader2, RotateCcw, SlidersHorizontal } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

type SettingRow = {
  key: string;
  value: string;
  category: string;
  label: string;
  description: string;
  isDefault: boolean;
  updatedAt: string | null;
};

export function ProxySettingsTab() {
  const [rows, setRows] = useState<SettingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/system-settings?category=proxy");
      const j = await res.json();
      if (j.success) setRows(j.data);
      else toast.error(j.error?.message ?? "加载失败");
    } catch {
      toast.error("网络错误");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function save(key: string) {
    const value = editing[key] ?? "";
    if (!value.trim()) { toast.error("地址不能为空"); return; }
    setSaving(key);
    try {
      const res = await fetch(`/api/system-settings/${encodeURIComponent(key)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: value.trim() }),
      });
      const j = await res.json();
      if (j.success) {
        toast.success("已保存");
        setEditing((p) => { const n = { ...p }; delete n[key]; return n; });
        load();
      } else {
        toast.error(j.error?.message ?? "保存失败");
      }
    } finally {
      setSaving(null);
    }
  }

  async function reset(key: string) {
    if (!confirm("确认恢复为默认值？")) return;
    setSaving(key);
    try {
      const res = await fetch(`/api/system-settings/${encodeURIComponent(key)}`, { method: "DELETE" });
      const j = await res.json();
      if (j.success) {
        toast.success("已重置");
        setEditing((p) => { const n = { ...p }; delete n[key]; return n; });
        load();
      } else {
        toast.error(j.error?.message ?? "重置失败");
      }
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="h-full flex flex-col gap-4 overflow-y-auto">
      <div className="shrink-0">
        <p className="text-sm text-muted-foreground">
          代理 / 外部服务地址。用于拉取节假日数据等外部资源。修改后立即生效。
        </p>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : rows.length === 0 ? (
        <EmptyState size="sm" icon={SlidersHorizontal} title="暂无可配置项" />
      ) : (
        <div className="space-y-4">
          {rows.map((row) => {
            const editVal = editing[row.key];
            const isEditing = editVal !== undefined;
            const dirty = isEditing && editVal !== row.value;
            return (
              <div key={row.key} className="rounded-md border p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-medium">{row.label}</h3>
                    {row.isDefault ? (
                      <Badge variant="secondary" className="text-xs">默认</Badge>
                    ) : (
                      <Badge variant="default" className="text-xs">已自定义</Badge>
                    )}
                  </div>
                  {!row.isDefault && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => reset(row.key)}
                      disabled={saving === row.key}
                    >
                      <RotateCcw className="w-3 h-3 mr-1" />
                      恢复默认
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{row.description}</p>
                <div className="flex gap-2">
                  <Input
                    value={isEditing ? editVal : row.value}
                    onChange={(e) =>
                      setEditing((p) => ({ ...p, [row.key]: e.target.value }))
                    }
                    placeholder="https://..."
                    className="font-mono text-xs"
                  />
                  {dirty && (
                    <>
                      <Button size="sm" onClick={() => save(row.key)} disabled={saving === row.key}>
                        {saving === row.key ? (
                          <><Loader2 className="w-3 h-3 mr-1 animate-spin" />保存中</>
                        ) : "保存"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setEditing((p) => { const n = { ...p }; delete n[row.key]; return n; })
                        }
                      >
                        取消
                      </Button>
                    </>
                  )}
                </div>
                <p className="text-[10px] text-muted-foreground font-mono">key: {row.key}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
