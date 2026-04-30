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
        // no-store 确保不会命中浏览器缓存（同浏览器切换用户时返回上一用户的列表）
        const res = await fetch("/api/campuses?simple=true", { cache: "no-store" });
        const json = await res.json();
        if (!json.success) return;
        const list: { id: string; name: string }[] = json.data || [];
        // 总是同步列表（即使为空），避免 localStorage 残留已删除校区
        setCampusList(list);
        // 当前选中校区不在返回列表中 → 重选第一个，若列表为空则清空
        if (!campusId || !list.some((c) => c.id === campusId)) {
          if (list.length > 0) setCampus(list[0].id, list[0].name);
          else setCampus(null, null);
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
