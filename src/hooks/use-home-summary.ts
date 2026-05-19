"use client";

import { useCallback, useEffect, useState } from "react";
import { useCampusStore } from "@/hooks/use-campus";
import type { HomeRole } from "@/lib/home-role";
import type { HomeSummaryDataMap } from "@/services/home-summary.service";

interface UseHomeSummaryResult<R extends HomeRole> {
  data: HomeSummaryDataMap[R] | null;
  loading: boolean;
  refresh: () => void;
}

/**
 * 首页 summary 数据 hook。
 *
 * Why: useState 在带 conditional types 的泛型下会 narrowing 失败（Dispatch<SetStateAction<X>>
 * 双向校验导致 X 必须同时满足所有 union 成员），用 unknown 中介绕开 + 出参 cast。
 */
export function useHomeSummary<R extends HomeRole>(role: R): UseHomeSummaryResult<R> {
  const campusId = useCampusStore((s) => s.campusId);
  const [data, setData] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ role });
    if (campusId) params.set("campusId", campusId);

    setLoading(true);
    fetch(`/api/home/summary?${params.toString()}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.success && json.data.role === role) {
          setData(json.data.data);
        }
      })
      .catch(() => {
        /* ignore — UI 保持 loading=false + data=null 占位 */
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [role, campusId, tick]);

  return { data: data as HomeSummaryDataMap[R] | null, loading, refresh };
}
