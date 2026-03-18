import { useState, useEffect, useRef, useCallback } from "react";

const PAGE_SIZE = 50;

interface DictItem {
  id: string; name: string; level: string; district: string; address: string | null;
}

interface UseDictSearchOptions {
  campusCity: string;
  /** 是否激活（用于延迟加载区划列表） */
  active: boolean;
}

/** 学校字典搜索 hook：支持筛选 + 滚动分页加载 */
export function useDictSearch({ campusCity, active }: UseDictSearchOptions) {
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<DictItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [filterLevel, setFilterLevel] = useState("");
  const [filterDistrict, setFilterDistrict] = useState("");
  const [districts, setDistricts] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const hasMore = results.length < total;

  // 加载区划列表
  useEffect(() => {
    if (active && campusCity) {
      fetch(`/api/school-dicts?districts=${encodeURIComponent(campusCity)}`)
        .then((r) => r.json())
        .then((j) => { if (j.success) setDistricts(j.data); })
        .catch(() => {});
    }
  }, [active, campusCity]);

  // 构建查询参数
  const buildParams = useCallback((pageNum: number) => {
    const params = new URLSearchParams({ pageSize: String(PAGE_SIZE), page: String(pageNum) });
    const kw = keyword.trim();
    if (kw) params.set("keyword", kw);
    if (campusCity) params.set("city", campusCity);
    if (filterLevel) params.set("level", filterLevel);
    if (filterDistrict) params.set("district", filterDistrict);
    return params;
  }, [keyword, campusCity, filterLevel, filterDistrict]);

  // 首次搜索
  const search = useCallback(async () => {
    const hasKeyword = keyword.trim().length > 0;
    const hasFilter = filterLevel || filterDistrict;
    if (!hasKeyword && !hasFilter) return;
    setSearching(true); setPage(1);
    try {
      const res = await fetch(`/api/school-dicts?${buildParams(1)}`);
      const json = await res.json();
      if (json.success) {
        setResults(json.data);
        setTotal(json.meta?.total ?? 0);
      }
    } catch { /* ignore */ } finally { setSearching(false); }
  }, [keyword, filterLevel, filterDistrict, buildParams]);

  // 加载更多
  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/school-dicts?${buildParams(nextPage)}`);
      const json = await res.json();
      if (json.success) {
        setResults((prev) => [...prev, ...json.data]);
        setPage(nextPage);
      }
    } catch { /* ignore */ } finally { setLoadingMore(false); }
  }, [page, loadingMore, hasMore, buildParams]);

  // 滚动监听
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    function handleScroll() {
      if (!el) return;
      const { scrollTop, scrollHeight, clientHeight } = el;
      if (scrollHeight - scrollTop - clientHeight < 80) loadMore();
    }
    el.addEventListener("scroll", handleScroll);
    return () => el.removeEventListener("scroll", handleScroll);
  }, [loadMore]);

  function reset() {
    setKeyword(""); setResults([]);
    setFilterLevel(""); setFilterDistrict("");
    setPage(1); setTotal(0);
  }

  return {
    keyword, setKeyword, results, searching, total, hasMore, loadingMore,
    filterLevel, setFilterLevel, filterDistrict, setFilterDistrict, districts,
    listRef, search, reset,
  };
}
