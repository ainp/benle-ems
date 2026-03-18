"use client";

import { useState, useEffect, useCallback } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { SchoolSelectDictPanel } from "@/components/school-select-dict-panel";

interface CampusSchoolOption {
  id: string;
  name: string;
  level: string;
  district: string;
}

interface SchoolSelectProps {
  value?: string | null;
  onChange: (value: string | null, level?: string) => void;
  campusId: string;
  placeholder?: string;
}

export function SchoolSelect({ value, onChange, campusId, placeholder = "请选择学校" }: SchoolSelectProps) {
  const [open, setOpen] = useState(false);
  const [schools, setSchools] = useState<CampusSchoolOption[]>([]);
  const [campusCity, setCampusCity] = useState("");

  const loadSchools = useCallback(() => {
    if (!campusId) return;
    fetch(`/api/campus-schools?campusId=${campusId}&simple=true`)
      .then((r) => r.json())
      .then((json) => { if (json.success) setSchools(json.data); })
      .catch(() => {});
  }, [campusId]);

  useEffect(() => { loadSchools(); }, [loadSchools]);

  // 加载校区城市信息
  useEffect(() => {
    if (!campusId) return;
    fetch("/api/campuses?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) {
        const campus = j.data.find((c: { id: string; city?: string }) => c.id === campusId);
        setCampusCity(campus?.city || "");
      }
    }).catch(() => {});
  }, [campusId]);

  const selectedSchool = schools.find((s) => s.id === value);

  // 字典面板回调：学校创建/启用成功
  function handleSchoolCreated(campusSchoolId: string, level?: string) {
    onChange(campusSchoolId, level);
    loadSchools();
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-full justify-between font-normal", !value && "text-muted-foreground")}
        >
          <span className="truncate">
            {selectedSchool ? `${selectedSchool.name}（${selectedSchool.level} · ${selectedSchool.district}）` : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[--radix-popover-trigger-width] p-0"
        align="start"
        onWheel={(e) => e.stopPropagation()}
      >
        <Command className="flex w-full flex-col rounded-md bg-popover text-popover-foreground">
          <CommandInput placeholder="搜索已启用学校..." />
          <CommandList
            style={{ maxHeight: 200, overflowY: "scroll", overscrollBehavior: "contain", WebkitOverflowScrolling: "touch" }}
          >
            <CommandEmpty>无匹配学校</CommandEmpty>
            <CommandGroup>
              {schools.map((school) => (
                <CommandItem
                  key={school.id}
                  value={school.name}
                  onSelect={() => {
                    const isDeselect = school.id === value;
                    onChange(isDeselect ? null : school.id, isDeselect ? undefined : school.level);
                    setOpen(false);
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === school.id ? "opacity-100" : "opacity-0")} />
                  <div>
                    <span>{school.name}</span>
                    <span className="text-xs text-muted-foreground ml-1">({school.level} · {school.district})</span>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>

          {/* 底部字典搜索/添加面板 */}
          <SchoolSelectDictPanel
            campusId={campusId}
            campusCity={campusCity}
            onSchoolCreated={handleSchoolCreated}
          />
        </Command>
      </PopoverContent>
    </Popover>
  );
}
