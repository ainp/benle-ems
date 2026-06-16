import { useState, useEffect, useRef, useCallback } from "react";

const PAGE_SIZE = 50;

interface DictItem {
  id: string; name: string; level: string; district: string; address: string | null;
}

interface UseDictSearchOptions {
  /** 校区城市：作为城市筛选的默认值（用户未手动切换前一直跟随它） */
  campusCity: string;
  /** 是否激活（用于延迟加载城市/区划列表） */
  active: boolean;
}

/** 学校字典搜索 hook：支持城市/类型/区划筛选 + 滚动分页加载 */
export function useDictSearch({ campusCity, active }: UseDictSearchOptions) {
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<DictItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [filterLevel, setFilterLevel] = useState("");
  const [filterDistrict, setFilterDistrict] = useState("");
  const [districts, setDistricts] = useState<string[]>([]);
  const [cities, setCities] = useState<string[]>([]);
  // 城市筛选：默认跟随校区城市，用户手动切换后固定
  const [city, setCityState] = useState(campusCity);
  const [cityTouched, setCityTouched] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const hasMore = results.length < total;

  // 用户未手动切城市时，城市跟随校区城市（campusCity 异步到达后同步）
  useEffect(() => {
    if (!cityTouched) setCityState(campusCity);
  }, [campusCity, cityTouched]);

  // 激活时懒加载全部字典城市列表（只取一次）
  useEffect(() => {
    if (active && cities.length === 0) {
      fetch("/api/school-dicts?cities=true")
        .then((r) => r.json())
        .then((j) => { if (j.success) setCities(j.data); })
        .catch(() => {});
    }
  }, [active, cities.length]);

  // 切换城市：重置区划筛选 + 清空旧城市的搜索结果
  const setCity = useCallback((c: string) => {
    setCityTouched(true);
    setCityState(c);
    setFilterDistrict("");
    setResults([]); setTotal(0); setPage(1);
  }, []);

  // 按当前城市加载区划列表
  useEffect(() => {
    if (!active) return;
    if (!city) { setDistricts([]); return; }
    fetch(`/api/school-dicts?districts=${encodeURIComponent(city)}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setDistricts(j.data); })
      .catch(() => {});
  }, [active, city]);

  // 构建查询参数
  const buildParams = useCallback((pageNum: number) => {
    const params = new URLSearchParams({ pageSize: String(PAGE_SIZE), page: String(pageNum) });
    const kw = keyword.trim();
    if (kw) params.set("keyword", kw);
    if (city) params.set("city", city);
    if (filterLevel) params.set("level", filterLevel);
    if (filterDistrict) params.set("district", filterDistrict);
    return params;
  }, [keyword, city, filterLevel, filterDistrict]);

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
    setCityTouched(false); setCityState(campusCity);
  }

  return {
    keyword, setKeyword, results, searching, total, hasMore, loadingMore,
    filterLevel, setFilterLevel, filterDistrict, setFilterDistrict, districts,
    city, setCity, cities,
    listRef, search, reset,
  };
}
