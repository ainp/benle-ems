"use client";

import { useState, useEffect } from "react";
import { ChevronRight, ChevronsUpDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { GRADE_TREE, getGradeDisplay } from "@/lib/grade-data";
import { cn, SELECTED_ITEM_CLASS } from "@/lib/utils";

interface GradeCascaderProps {
  value?: string;
  onChange: (value: string | undefined) => void;
  placeholder?: string;
  disabled?: boolean;
  /** 外部传入的默认学段（如 "幼儿园"/"小学"/"初中"），用于自动定位左列 */
  defaultCategory?: string;
}

export function GradeCascader({ value, onChange, placeholder = "请选择年级", disabled, defaultCategory }: GradeCascaderProps) {
  const [open, setOpen] = useState(false);
  const [activeGroup, setActiveGroup] = useState<number>(0);

  // 当 defaultCategory 变化时，自动定位到对应学段
  useEffect(() => {
    if (!defaultCategory) return;
    const idx = GRADE_TREE.findIndex((g) => g.label === defaultCategory);
    if (idx >= 0) setActiveGroup(idx);
  }, [defaultCategory]);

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
          <span className="truncate">{value ? getGradeDisplay(value) : placeholder}</span>
          <div className="flex items-center gap-1 ml-2 shrink-0">
            {value && (
              <X
                className="h-3.5 w-3.5 opacity-50 hover:opacity-100"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(undefined);
                }}
              />
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[320px] p-0" align="start">
        <div className="flex h-[240px]">
          {/* 左列：学段 */}
          <div className="w-[100px] border-r overflow-y-auto">
            {GRADE_TREE.map((group, idx) => (
              <button
                key={group.label}
                type="button"
                className={cn(
                  "relative flex w-full items-center justify-between px-3 py-2 text-sm hover:bg-accent",
                  activeGroup === idx && SELECTED_ITEM_CLASS
                )}
                onClick={() => setActiveGroup(idx)}
              >
                {group.label}
                <ChevronRight className="h-3.5 w-3.5 opacity-50" />
              </button>
            ))}
          </div>
          {/* 右列：年级 */}
          <div className="flex-1 overflow-y-auto p-1">
            {GRADE_TREE[activeGroup].children.map((grade) => (
              <button
                key={grade}
                type="button"
                className={cn(
                  "relative flex w-full items-center rounded-sm px-3 py-2 text-sm hover:bg-accent",
                  value === grade && SELECTED_ITEM_CLASS
                )}
                onClick={() => {
                  onChange(grade);
                  setOpen(false);
                }}
              >
                {grade}
              </button>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
