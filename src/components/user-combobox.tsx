"use client";

import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type ComboboxCandidate = {
  id: string;
  nickname: string;
  username: string;
  roleCodes?: string[];
  roleNames?: string[];
  campuses?: { id: string; name: string }[];
};

interface Props {
  candidates: ComboboxCandidate[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  /** 当列表为空时的提示 */
  emptyMessage?: string;
  /** 单选时已选中候选人会高亮，但仍可重选；显示 disabled 时禁用整个 trigger */
  disabled?: boolean;
}

/** 候选人 Combobox：支持搜索 (nickname/username/角色名) + 按校区分组展示 */
export function UserCombobox({
  candidates,
  value,
  onChange,
  placeholder = "选择接收人",
  emptyMessage = "未找到候选人",
  disabled = false,
}: Props) {
  const [open, setOpen] = useState(false);

  const selected = candidates.find((c) => c.id === value);

  // 按校区分组（候选人可能跨多个校区，每个校区都列一遍方便用户从校区维度找人）
  const grouped = useMemo(() => {
    const map = new Map<string, { campusName: string; items: ComboboxCandidate[] }>();
    for (const c of candidates) {
      const cs = c.campuses && c.campuses.length > 0 ? c.campuses : [{ id: "_none", name: "未分配校区" }];
      for (const camp of cs) {
        const slot = map.get(camp.id) ?? { campusName: camp.name, items: [] };
        slot.items.push(c);
        map.set(camp.id, slot);
      }
    }
    return [...map.values()].sort((a, b) => a.campusName.localeCompare(b.campusName, "zh"));
  }, [candidates]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between font-normal"
        >
          {selected ? (
            <span className="truncate text-left">
              {selected.nickname}
              <span className="ml-2 text-xs text-muted-foreground">{selected.username}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command
          filter={(itemValue, search) => {
            // itemValue 是我们 CommandItem 的 value（由 nickname + username + roles 拼成）
            return itemValue.toLowerCase().includes(search.toLowerCase()) ? 1 : 0;
          }}
        >
          <CommandInput placeholder="搜索姓名 / 登录名 / 角色..." className="h-9" />
          <CommandList>
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            {grouped.map((g, idx) => (
              <CommandGroup
                key={`${g.campusName}_${idx}`}
                heading={`${g.campusName}（${g.items.length}）`}
              >
                {g.items.map((c) => {
                  // searchable 文本：nickname + username + 角色名（用 + 分隔，不出现在显示中）
                  const searchable = [c.nickname, c.username, ...(c.roleNames ?? [])].join(" ");
                  return (
                    <CommandItem
                      key={`${g.campusName}_${c.id}`}
                      value={searchable}
                      onSelect={() => {
                        onChange(c.id);
                        setOpen(false);
                      }}
                    >
                      <Check
                        className={cn(
                          "mr-2 h-4 w-4",
                          c.id === value ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm">{c.nickname}</div>
                        <div className="text-xs text-muted-foreground flex gap-2">
                          <span className="font-mono">{c.username}</span>
                          {c.roleNames && c.roleNames.length > 0 && (
                            <span>· {c.roleNames.join(" / ")}</span>
                          )}
                        </div>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
