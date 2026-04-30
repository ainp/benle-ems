"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";

interface StudentOption {
  id: string;
  name: string;
  mobile: string | null;
}

interface StudentComboboxProps {
  value?: string;
  onChange: (studentId: string) => void;
  campusId: string;
  placeholder?: string;
  disabled?: boolean;
}

export function StudentCombobox({
  value,
  onChange,
  campusId,
  placeholder = "搜索并选择学生",
  disabled,
}: StudentComboboxProps) {
  const [open, setOpen] = useState(false);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [selected, setSelected] = useState<StudentOption | null>(null);
  const [inputValue, setInputValue] = useState("");
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null);

  const fetchStudents = useCallback(async (search: string) => {
    if (!campusId) return;
    setLoading(true);
    try {
      const PAGE_SIZE = 100; // API 允许的最大值
      const params = new URLSearchParams({ campusId, pageSize: String(PAGE_SIZE), page: "1" });
      if (search.trim()) params.set("keyword", search.trim());
      const res = await fetch(`/api/students?${params}`);
      const json = await res.json();
      if (!json.success) { setStudents([]); return; }
      const total = json.meta?.total ?? json.data?.length ?? 0;
      let allData: StudentOption[] = json.data ?? [];
      // 如果有更多页，逐页加载合并
      const totalPages = Math.ceil(total / PAGE_SIZE);
      for (let p = 2; p <= totalPages; p++) {
        params.set("page", String(p));
        const r = await fetch(`/api/students?${params}`);
        const j = await r.json();
        if (j.success && Array.isArray(j.data)) allData = allData.concat(j.data);
      }
      setStudents(allData.map((s: StudentOption) => ({
        id: s.id, name: s.name, mobile: s.mobile,
      })));
    } catch {
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, [campusId]);

  // 打开弹窗时加载数据
  useEffect(() => {
    if (open && campusId) {
      setInputValue("");
      fetchStudents("");
    }
  }, [open, campusId, fetchStudents]);

  // 搜索关键字变化时防抖查询
  function handleInputChange(val: string) {
    setInputValue(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchStudents(val), 300);
  }

  // 回填已选学生名称
  useEffect(() => {
    if (!value) { setSelected(null); return; }
    const found = students.find((s) => s.id === value);
    if (found) { setSelected(found); return; }
    if (selected?.id === value) return;
    fetch(`/api/students/${value}`)
      .then((r) => r.json())
      .then((json) => {
        if (json.success && json.data) {
          setSelected({ id: json.data.id, name: json.data.name, mobile: json.data.mobile });
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const displayText = selected
    ? `${selected.name}${selected.mobile ? ` (${selected.mobile})` : ""}`
    : placeholder;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn("w-full justify-between font-normal", !value && "text-muted-foreground")}
        >
          <span className="truncate">{displayText}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[--radix-popover-trigger-width] min-w-[400px] p-0"
        align="start"
        onWheel={(e) => e.stopPropagation()}
      >
        <Command className="flex w-full flex-col rounded-md bg-popover text-popover-foreground" shouldFilter={false}>
          <CommandInput
            placeholder="输入姓名或手机号搜索..."
            value={inputValue}
            onValueChange={handleInputChange}
          />
          <CommandList
            style={{ maxHeight: "min(60vh, 480px)", overflowY: "auto", overscrollBehavior: "contain", WebkitOverflowScrolling: "touch" }}
          >
            {loading ? (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                <span className="ml-2 text-sm text-muted-foreground">搜索中...</span>
              </div>
            ) : students.length === 0 ? (
              <CommandEmpty>未找到学生</CommandEmpty>
            ) : (
              <CommandGroup>
                {students.map((student) => (
                  <CommandItem
                    key={student.id}
                    value={student.id}
                    onSelect={() => {
                      onChange(student.id);
                      setSelected(student);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn("mr-2 h-4 w-4", value === student.id ? "opacity-100" : "opacity-0")} />
                    <span>{student.name}</span>
                    {student.mobile && (
                      <span className="ml-2 text-muted-foreground text-xs">{student.mobile}</span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
