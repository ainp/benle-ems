"use client";

import { useEffect } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCampusStore } from "@/hooks/use-campus";
import { useTabStore } from "@/hooks/use-tab-store";
import { useRouter } from "next/navigation";

export function CampusSwitcher() {
  const { campusId, campusList, setCampus, setCampusList } = useCampusStore();
  const clearAllTabs = useTabStore((s) => s.clearAll);
  const router = useRouter();

  // 加载校区列表（后端按用户权限过滤）
  useEffect(() => {
    async function fetchCampuses() {
      try {
        const res = await fetch("/api/campuses?simple=true");
        const json = await res.json();
        if (json.success && json.data.length > 0) {
          setCampusList(json.data);
          // 默认选中第一个校区，或当前选中的不在权限范围内时重置
          if (!campusId || !json.data.some((c: { id: string }) => c.id === campusId)) {
            setCampus(json.data[0].id, json.data[0].name);
          }
        }
      } catch {
        // 静默失败，校区列表可能还未初始化
      }
    }
    fetchCampuses();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (campusList.length === 0) {
    return (
      <div className="px-2 py-1.5 text-sm text-muted-foreground">
        暂无校区
      </div>
    );
  }

  return (
    <Select
      value={campusId ?? undefined}
      onValueChange={(value) => {
        const campus = campusList.find((c) => c.id === value);
        if (campus) {
          setCampus(campus.id, campus.name);
          clearAllTabs();
          router.push("/");
        }
      }}
    >
      <SelectTrigger className="w-full">
        <SelectValue placeholder="选择校区" />
      </SelectTrigger>
      <SelectContent>
        {campusList.map((campus) => (
          <SelectItem key={campus.id} value={campus.id}>
            {campus.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
