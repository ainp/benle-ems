"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import type { SchoolDictOption } from "./school-select-types";

interface SchoolDictSearchProps {
  campusId: string;
  campusCity: string;
  creating: boolean;
  setCreating: (v: boolean) => void;
  onSelect: (id: string) => void;
  loadSchools: () => void;
  onCancel: () => void;
  onSwitchToAdd: () => void;
}

// 字典搜索子组件：从学校字典中搜索并启用学校
export function SchoolDictSearch({
  campusId,
  campusCity,
  creating,
  setCreating,
  onSelect,
  loadSchools,
  onCancel,
  onSwitchToAdd,
}: SchoolDictSearchProps) {
  const [dictKeyword, setDictKeyword] = useState("");
  const [dictResults, setDictResults] = useState<SchoolDictOption[]>([]);
  const [dictSearching, setDictSearching] = useState(false);

  // 从字典搜索
  async function searchDict() {
    if (!dictKeyword.trim()) return;
    setDictSearching(true);
    try {
      const params = new URLSearchParams({ keyword: dictKeyword.trim(), pageSize: "20" });
      if (campusCity) params.set("city", campusCity);
      const res = await fetch(`/api/school-dicts?${params}`);
      const json = await res.json();
      if (json.success) setDictResults(json.data);
    } catch {
      toast.error("搜索失败");
    } finally {
      setDictSearching(false);
    }
  }

  // 从字典选中 → 创建 CampusSchool 并选中
  async function selectFromDict(dict: SchoolDictOption) {
    setCreating(true);
    try {
      const res = await fetch("/api/campus-schools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolDictId: dict.id, campusId }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("学校已启用");
        onSelect(json.data.id);
        loadSchools();
      } else {
        toast.error(json.error?.message || "启用失败");
      }
    } catch {
      toast.error("启用失败");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          value={dictKeyword}
          onChange={(e) => setDictKeyword(e.target.value)}
          placeholder={campusCity ? `在${campusCity}搜索学校...` : "搜索学校字典..."}
          className="h-8 text-sm"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); searchDict(); } }}
          autoFocus
        />
        <Button type="button" size="sm" className="h-8 shrink-0" onClick={searchDict} disabled={dictSearching}>
          {dictSearching ? "..." : <Search className="h-3 w-3" />}
        </Button>
      </div>
      {dictResults.length > 0 && (
        <div className="max-h-32 overflow-y-auto space-y-1">
          {dictResults.map((d) => (
            <button
              key={d.id}
              type="button"
              className="flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent text-left"
              onClick={() => selectFromDict(d)}
              disabled={creating}
            >
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">{d.name}</p>
                <p className="text-xs text-muted-foreground">{d.level} · {d.district}</p>
              </div>
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className="text-xs text-muted-foreground hover:text-foreground"
          onClick={onSwitchToAdd}
        >
          找不到？添加到字典
        </button>
        <button
          type="button"
          className="text-xs text-muted-foreground hover:text-foreground ml-auto"
          onClick={onCancel}
        >
          取消
        </button>
      </div>
    </div>
  );
}
