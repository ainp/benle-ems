"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Search, User, Target, ShoppingCart, AlertCircle } from "lucide-react";
import { useCampusStore } from "@/hooks/use-campus";
import { useTabStore, getTabTitle } from "@/hooks/use-tab-store";

interface SearchResult {
  students: Array<{ id: string; name: string; mobile: string | null; campusName: string | null }>;
  leads: Array<{ id: string; name: string; mobile: string | null; campusName: string | null }>;
  orders: Array<{ id: string; no: string; studentName: string; campusName: string }>;
  totalHits: number;
}

export function GlobalSearch() {
  const router = useRouter();
  const campusId = useCampusStore((s) => s.campusId);
  const { openTab, setActive } = useTabStore();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);

  // 防抖搜索
  const doSearch = useCallback((q: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!q.trim()) {
      setResults(null);
      setOpen(false);
      setSearchError(false);
      return;
    }

    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      setSearchError(false);
      try {
        const params = new URLSearchParams({ q });
        if (campusId) params.set("campusId", campusId);
        const res = await fetch(`/api/search?${params}`);
        const json = await res.json();
        if (json.success) {
          setResults(json.data);
          setOpen(true);
        } else {
          setSearchError(true);
          setOpen(true);
        }
      } catch {
        setSearchError(true);
        setOpen(true);
      }
      setLoading(false);
    }, 300);
  }, [campusId]);

  useEffect(() => { doSearch(query); }, [query, doSearch]);

  // 点击外部关闭
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // Esc 关闭并清空
  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      setOpen(false);
      setQuery("");
      inputRef.current?.blur();
    }
  }

  // 点击结果：打开 Tab + 导航
  function navigate(path: string) {
    setOpen(false);
    setQuery("");
    const title = getTabTitle(path);
    openTab(path, title);
    setActive(path);
    router.push(path);
  }

  const hasResults = results && results.totalHits > 0;
  const searched = query.trim().length > 0 && !loading;

  return (
    <div ref={containerRef} className="relative w-full max-w-sm">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        placeholder="搜索学生、线索、订单..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => query.trim() && (hasResults || searched) && setOpen(true)}
        onKeyDown={handleKeyDown}
        className="pl-9 h-9"
      />
      {loading && (
        <div className="absolute right-3 top-1/2 -translate-y-1/2">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
        </div>
      )}

      {/* 搜索结果下拉 */}
      {open && (
        <div className="absolute top-full left-0 right-0 z-50 mt-1 max-h-80 overflow-auto rounded-md border bg-popover p-1 shadow-md">
          {searchError ? (
            <div className="flex items-center justify-center gap-2 px-3 py-6 text-sm text-destructive">
              <AlertCircle className="h-4 w-4" />
              <span>搜索服务异常，请稍后重试</span>
            </div>
          ) : !hasResults ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              未找到与&ldquo;{query.trim()}&rdquo;相关的内容
            </p>
          ) : (
            <>
              {results.students.length > 0 && (
                <div>
                  <p className="px-3 py-1.5 text-xs font-medium text-muted-foreground">学生</p>
                  {results.students.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => navigate(`/students/${s.id}`)}
                      className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-sm hover:bg-accent"
                    >
                      <User className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="font-medium">{s.name}</span>
                      {s.mobile && <span className="text-xs text-muted-foreground">{s.mobile}</span>}
                      {s.campusName && <span className="ml-auto text-xs text-muted-foreground">{s.campusName}</span>}
                    </button>
                  ))}
                </div>
              )}

              {results.leads.length > 0 && (
                <div>
                  <p className="px-3 py-1.5 text-xs font-medium text-muted-foreground">线索</p>
                  {results.leads.map((l) => (
                    <button
                      key={l.id}
                      onClick={() => navigate(`/marketing/${l.id}`)}
                      className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-sm hover:bg-accent"
                    >
                      <Target className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="font-medium">{l.name}</span>
                      {l.mobile && <span className="text-xs text-muted-foreground">{l.mobile}</span>}
                      {l.campusName && <span className="ml-auto text-xs text-muted-foreground">{l.campusName}</span>}
                    </button>
                  ))}
                </div>
              )}

              {results.orders.length > 0 && (
                <div>
                  <p className="px-3 py-1.5 text-xs font-medium text-muted-foreground">订单</p>
                  {results.orders.map((o) => (
                    <button
                      key={o.id}
                      onClick={() => navigate(`/orders/${o.id}`)}
                      className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-sm hover:bg-accent"
                    >
                      <ShoppingCart className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="font-mono text-xs">{o.no}</span>
                      <span className="font-medium">{o.studentName}</span>
                      <span className="ml-auto text-xs text-muted-foreground">{o.campusName}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
