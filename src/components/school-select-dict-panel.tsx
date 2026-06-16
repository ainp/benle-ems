"use client";

import { useState } from "react";
import { Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDictSearch } from "@/hooks/use-dict-search";
import { toast } from "sonner";

interface SchoolSelectDictPanelProps {
  campusId: string;
  campusCity: string;
  onSchoolCreated: (campusSchoolId: string, level?: string) => void;
}

/** 学校字典搜索/添加面板：从字典搜索学校并启用到当前校区，或添加新学校到字典 */
export function SchoolSelectDictPanel({ campusId, campusCity, onSchoolCreated }: SchoolSelectDictPanelProps) {
  const [dictMode, setDictMode] = useState(false);
  const [addDictMode, setAddDictMode] = useState(false);
  const [newSchool, setNewSchool] = useState({ name: "", level: "", district: "", address: "" });
  const [isCreating, setIsCreating] = useState(false);

  const dict = useDictSearch({ campusCity, active: dictMode });

  // 城市下拉选项：确保当前城市（默认校区城市）始终可选，即便尚未在字典城市列表中
  const cityOptions = dict.city && !dict.cities.includes(dict.city)
    ? [dict.city, ...dict.cities] : dict.cities;

  function resetAll() {
    setAddDictMode(false); setDictMode(false);
    setNewSchool({ name: "", level: "", district: "", address: "" });
    dict.reset();
  }

  async function selectFromDict(d: { id: string; level?: string }) {
    setIsCreating(true);
    try {
      const res = await fetch("/api/campus-schools", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolDictId: d.id, campusId }),
      });
      const json = await res.json();
      if (json.success) { toast.success("学校已启用"); onSchoolCreated(json.data.id, d.level); resetAll(); }
      else toast.error(json.error?.message || "启用失败");
    } catch { toast.error("启用失败"); }
    finally { setIsCreating(false); }
  }

  async function handleAddToDict() {
    if (!newSchool.name.trim() || !newSchool.level || !newSchool.district.trim()) {
      toast.error("请填写必填字段"); return;
    }
    setIsCreating(true);
    try {
      const res = await fetch("/api/campus-schools", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          _action: "addToDict", campusId, name: newSchool.name.trim(),
          level: newSchool.level, city: dict.city || campusCity || "未知",
          district: newSchool.district.trim(), address: newSchool.address.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (json.success) { toast.success("学校已添加并启用"); onSchoolCreated(json.data.id, newSchool.level); resetAll(); }
      else toast.error(json.error?.message || "添加失败");
    } catch { toast.error("添加失败"); }
    finally { setIsCreating(false); }
  }

  const updateField = (field: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setNewSchool((s) => ({ ...s, [field]: e.target.value }));

  if (addDictMode) {
    return (
      <div className="border-t p-2 space-y-2">
        <p className="text-xs font-medium text-muted-foreground">添加新学校到字典并启用</p>
        <Input value={newSchool.name} onChange={updateField("name")}
          placeholder="学校名称 *" className="h-8 text-sm" autoFocus />
        <div className="grid grid-cols-2 gap-2">
          <select value={newSchool.level} onChange={updateField("level")}
            className="h-8 text-sm rounded-md border px-2">
            <option value="">学校类型 *</option>
            <option value="幼儿园">幼儿园</option>
            <option value="小学">小学</option>
            <option value="初中">初中</option>
          </select>
          <Input value={newSchool.district} onChange={updateField("district")}
            placeholder="区划 *" className="h-8 text-sm" />
        </div>
        <Input value={newSchool.address} onChange={updateField("address")}
          placeholder="地址（选填）" className="h-8 text-sm" />
        <div className="flex gap-2">
          <Button type="button" size="sm" className="h-8" onClick={handleAddToDict} disabled={isCreating}>
            {isCreating ? "..." : "添加并启用"}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-8" onClick={resetAll}>取消</Button>
        </div>
      </div>
    );
  }

  if (dictMode) {
    return (
      <div className="border-t p-2 space-y-2">
        <div className="flex flex-wrap gap-2">
          <select value={dict.city} onChange={(e) => dict.setCity(e.target.value)}
            className="h-8 text-xs rounded-md border px-1.5 w-24 shrink-0">
            {cityOptions.length === 0 && <option value="">全部城市</option>}
            {cityOptions.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={dict.filterLevel} onChange={(e) => dict.setFilterLevel(e.target.value)}
            className="h-8 text-xs rounded-md border px-1.5 w-20 shrink-0">
            <option value="">全部类型</option>
            <option value="幼儿园">幼儿园</option>
            <option value="小学">小学</option>
            <option value="初中">初中</option>
          </select>
          {dict.districts.length > 0 && (
            <select value={dict.filterDistrict} onChange={(e) => dict.setFilterDistrict(e.target.value)}
              className="h-8 text-xs rounded-md border px-1.5 w-24 shrink-0">
              <option value="">全部区划</option>
              {dict.districts.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          )}
        </div>
        <div className="flex gap-2">
          <Input value={dict.keyword} onChange={(e) => dict.setKeyword(e.target.value)}
            placeholder={dict.city ? `在${dict.city}搜索学校...` : "搜索学校字典..."}
            className="h-8 text-sm" autoFocus
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); dict.search(); } }} />
          <Button type="button" size="sm" className="h-8 shrink-0" onClick={dict.search} disabled={dict.searching}>
            {dict.searching ? "..." : <Search className="h-3 w-3" />}
          </Button>
        </div>
        {dict.results.length > 0 && (
          <>
            <p className="text-[11px] text-muted-foreground">
              共 {dict.total} 条{dict.hasMore ? `，已加载 ${dict.results.length} 条` : ""}
            </p>
            <div ref={dict.listRef} className="max-h-48 overflow-y-auto space-y-1">
              {dict.results.map((d) => (
                <button key={d.id} type="button" disabled={isCreating}
                  className="flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent text-left"
                  onClick={() => selectFromDict(d)}>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium truncate">{d.name}</p>
                    <p className="text-xs text-muted-foreground">{d.level} · {d.district}</p>
                  </div>
                </button>
              ))}
              {dict.loadingMore && (
                <p className="text-center text-[11px] text-muted-foreground py-1">加载中...</p>
              )}
            </div>
          </>
        )}
        <div className="flex gap-2">
          <button type="button" className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => { setDictMode(false); setAddDictMode(true); }}>
            找不到？添加到字典
          </button>
          <button type="button" className="text-xs text-muted-foreground hover:text-foreground ml-auto"
            onClick={() => { setDictMode(false); dict.reset(); }}>
            取消
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="border-t p-2">
      <button type="button" onClick={() => setDictMode(true)}
        className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground">
        <Plus className="h-4 w-4" />
        从字典搜索并启用学校
      </button>
    </div>
  );
}
