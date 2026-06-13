"use client";

import { useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Search } from "lucide-react";
import { cn, SELECTED_ITEM_CLASS } from "@/lib/utils";

interface SchoolItem {
  schoolDictId: string;
  name: string;
  level: string;
  city: string;
  district: string;
  studentCount: number;
  inOwnCampus: boolean;
}

interface SchoolPickerProps {
  selectedSchoolDictId: string | null;
  onSelect: (schoolDictId: string) => void;
}

export function SchoolPicker({ selectedSchoolDictId, onSelect }: SchoolPickerProps) {
  const [cities, setCities] = useState<string[]>([]);
  const [city, setCity] = useState<string>("all");
  const [keyword, setKeyword] = useState("");
  const [schools, setSchools] = useState<SchoolItem[]>([]);
  const [loading, setLoading] = useState(false);

  // 拉城市下拉
  useEffect(() => {
    fetch("/api/school-dicts?cities=true")
      .then((r) => r.json())
      .then((j) => j.success && setCities(j.data));
  }, []);

  // 拉学校列表
  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: "1", pageSize: "200" });
    if (city !== "all") params.set("city", city);
    if (keyword.trim()) params.set("keyword", keyword.trim());
    fetch(`/api/admin/schoolin/schools?${params}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setSchools(j.data);
      })
      .finally(() => setLoading(false));
  }, [city, keyword]);

  const grouped = useMemo(() => {
    const own = schools.filter((s) => s.inOwnCampus);
    const others = schools.filter((s) => !s.inOwnCampus);
    return { own, others };
  }, [schools]);

  return (
    <div className="flex h-full w-72 flex-col border-r bg-card">
      <div className="space-y-2 border-b p-3">
        <h3 className="text-sm font-semibold">学校选择</h3>
        <Select value={city} onValueChange={setCity}>
          <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="全部城市" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部城市</SelectItem>
            {cities.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative">
          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索学校名"
            className="h-8 pl-7 text-sm"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {loading && <div className="p-4 text-center text-xs text-muted-foreground">加载中...</div>}
        {!loading && schools.length === 0 && (
          <div className="p-4 text-center text-xs text-muted-foreground">无匹配学校</div>
        )}
        {grouped.own.length > 0 && (
          <div className="mb-3">
            <div className="mb-1 px-2 text-xs font-medium text-muted-foreground">本校区生源</div>
            {grouped.own.map((s) => (
              <SchoolRow key={s.schoolDictId} school={s} selected={selectedSchoolDictId === s.schoolDictId} onClick={() => onSelect(s.schoolDictId)} />
            ))}
          </div>
        )}
        {grouped.others.length > 0 && (
          <div>
            {grouped.own.length > 0 && (
              <div className="mb-1 px-2 text-xs font-medium text-muted-foreground">其他学校</div>
            )}
            {grouped.others.map((s) => (
              <SchoolRow key={s.schoolDictId} school={s} selected={selectedSchoolDictId === s.schoolDictId} onClick={() => onSelect(s.schoolDictId)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SchoolRow({ school, selected, onClick }: { school: SchoolItem; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative block w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors",
        selected ? SELECTED_ITEM_CLASS : "hover:bg-accent/50",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium">{school.name}</span>
        <Badge variant={selected ? "default" : "secondary"} className="shrink-0 text-[10px]">{school.studentCount}</Badge>
      </div>
      <div className="mt-0.5 text-[10px] text-muted-foreground">
        {school.city}·{school.district}·{school.level}
      </div>
    </button>
  );
}
