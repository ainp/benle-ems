"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  User, Target, ShoppingCart, GraduationCap, FileText, Users as UsersIcon,
  RotateCcw, Percent, Package, Banknote, AlertCircle, Loader2,
  History, X, Trash2, Sparkles,
} from "lucide-react";
import { useCampusStore } from "@/hooks/use-campus";
import { useTabStore, getTabTitle } from "@/hooks/use-tab-store";
import type {
  GlobalSearchResult, BestMatch,
  StudentDoc, LeadDoc, OrderDoc, ClassDoc, AgreementDoc,
  UserDoc, RefundDoc, DiscountPolicyDoc, CourseSkuDoc, ReconciliationDoc,
} from "@/services/search-query.service";

const HISTORY_KEY = "ems_search_history_v1";
const HISTORY_MAX = 5;
/** 最佳匹配行尾的类别标签（让用户一眼看清命中的是哪类实体，如"吕金鉴 · 员工"） */
const BEST_KIND_LABEL: Record<BestMatch["kind"], string> = {
  students: "学生", leads: "线索", orders: "订单", classes: "班级", agreements: "合同",
  users: "员工", refunds: "退款", policies: "优惠政策", skus: "课程规格", reconciliations: "对账",
};
/** 与 search-query.service `limit:5` × 10 类对齐，用于"共 N 条·展示前 M"文案 */
const RESULTS_PER_INDEX = 5;
const TOTAL_INDEXES = 10;

interface HistoryEntry {
  q: string;
  ts: number;
  hitCount: number;
}

function readHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((e) => e && typeof e.q === "string" && typeof e.ts === "number" && typeof e.hitCount === "number");
  } catch {
    return [];
  }
}

function writeHistory(list: HistoryEntry[]) {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX)));
  } catch {
    // 忽略容量超限
  }
}

function upsertHistory(q: string, hitCount: number): HistoryEntry[] {
  const trimmed = q.trim();
  if (!trimmed) return readHistory();
  const cur = readHistory();
  const dedup = cur.filter((e) => e.q !== trimmed);
  const next = [{ q: trimmed, ts: Date.now(), hitCount }, ...dedup].slice(0, HISTORY_MAX);
  writeHistory(next);
  return next;
}

/** 命令面板组件：⌘K / Ctrl+K 全局唤起；服务端搜索 10 类 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const campusId = useCampusStore((s) => s.campusId);
  const { openTab, setActive } = useTabStore();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GlobalSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // cmdk 受控高亮：回车命中此 value（默认 = 全局最佳匹配，否则第一个非空分组首项）
  const [selectedValue, setSelectedValue] = useState("");
  const [history, setHistory] = useState<HistoryEntry[]>(() => (typeof window !== "undefined" ? readHistory() : []));
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastWrittenRef = useRef<string>("");

  const doSearch = useCallback((q: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (abortRef.current) abortRef.current.abort();
    if (!q.trim()) {
      setResults(null); setError(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true); setError(false);
      try {
        const params = new URLSearchParams({ q });
        if (campusId) params.set("campusId", campusId);
        const res = await fetch(`/api/search?${params}`, { signal: controller.signal });
        const json = await res.json();
        if (controller.signal.aborted) return;
        if (json.success) {
          setResults(json.data);
          const trimmed = q.trim();
          if (trimmed && lastWrittenRef.current !== trimmed) {
            lastWrittenRef.current = trimmed;
            setHistory(upsertHistory(trimmed, json.data.totalHits ?? 0));
          }
        } else {
          setError(true);
        }
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);
  }, [campusId]);

  useEffect(() => { doSearch(query); }, [query, doSearch]);

  // 结果更新后重置受控高亮：最佳匹配优先，否则第一个非空分组首项（维持原"首项高亮"语义）
  useEffect(() => {
    if (!results) { setSelectedValue(""); return; }
    if (results.bestMatches.length > 0) {
      const b = results.bestMatches[0];
      setSelectedValue(`best:${b.kind}:${b.id}`);
      return;
    }
    const order: Array<[string, Array<{ id: string }>]> = [
      ["students", results.students], ["leads", results.leads], ["orders", results.orders],
      ["classes", results.classes], ["agreements", results.agreements], ["users", results.users],
      ["refunds", results.refunds], ["policies", results.policies], ["skus", results.skus],
      ["reconciliations", results.reconciliations],
    ];
    for (const [kind, arr] of order) {
      if (arr.length > 0) { setSelectedValue(`${kind}:${arr[0].id}`); return; }
    }
    setSelectedValue("");
  }, [results]);

  useEffect(() => {
    if (!open) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (abortRef.current) abortRef.current.abort();
      setQuery(""); setResults(null); setError(false); setLoading(false);
      lastWrittenRef.current = "";
    }
  }, [open]);

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (abortRef.current) abortRef.current.abort();
  }, []);

  const removeHistory = useCallback((q: string) => {
    const next = readHistory().filter((e) => e.q !== q);
    writeHistory(next);
    setHistory(next);
  }, []);

  const clearHistory = useCallback(() => {
    writeHistory([]);
    setHistory([]);
  }, []);

  const navigate = useCallback((path: string) => {
    onOpenChange(false);
    const title = getTabTitle(path);
    openTab(path, title);
    setActive(path);
    router.push(path);
  }, [onOpenChange, openTab, setActive, router]);

  // 员工深链：tab 复用干净的 /settings，URL 带 query 定位到「用户管理」并预填搜索 + 高亮
  const navigateUser = useCallback((userId: string, username: string) => {
    onOpenChange(false);
    const base = "/settings";
    openTab(base, getTabTitle(base));
    setActive(base);
    router.push(`/settings?tab=users&highlight=${encodeURIComponent(userId)}&q=${encodeURIComponent(username)}`);
  }, [onOpenChange, openTab, setActive, router]);

  // 渲染单条"最佳匹配"行（value 用 best: 前缀，避免与下方分类组重复）；按 kind 派发跳转
  const renderBestMatchItem = (bm: BestMatch) => {
    if (!results) return null;
    const v = `best:${bm.kind}:${bm.id}`;
    const label = BEST_KIND_LABEL[bm.kind];
    const tail = (text?: string | null) => (
      <span className="ml-auto text-xs text-muted-foreground">{label}{text ? ` · ${text}` : ""}</span>
    );
    switch (bm.kind) {
      case "students": {
        const d = results.students.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/students/${d.id}`)}>
            <User className="text-muted-foreground" />
            <span className="font-medium">{d.name}</span>
            {d.mobile ? <span className="text-xs text-muted-foreground">{d.mobile}</span> : null}
            {tail(d.campusName)}
          </CommandItem>
        ) : null;
      }
      case "leads": {
        const d = results.leads.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/marketing/${d.id}`)}>
            <Target className="text-muted-foreground" />
            <span className="font-medium">{d.name}</span>
            {d.mobile ? <span className="text-xs text-muted-foreground">{d.mobile}</span> : null}
            {tail(d.campusName)}
          </CommandItem>
        ) : null;
      }
      case "orders": {
        const d = results.orders.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/orders/${d.id}`)}>
            <ShoppingCart className="text-muted-foreground" />
            <span className="font-medium">{d.studentName}</span>
            <span className="font-mono text-xs text-muted-foreground">{d.no}</span>
            {tail(d.campusName)}
          </CommandItem>
        ) : null;
      }
      case "classes": {
        const d = results.classes.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/classes/${d.id}`)}>
            <GraduationCap className="text-muted-foreground" />
            <span className="font-medium">{d.name}</span>
            {d.courseName ? <span className="text-xs text-muted-foreground">·{d.courseName}</span> : null}
            {tail(d.campusName)}
          </CommandItem>
        ) : null;
      }
      case "agreements": {
        const d = results.agreements.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/orders/${d.orderId}`)}>
            <FileText className="text-muted-foreground" />
            <span className="font-medium">{d.studentName ?? d.agreementNo}</span>
            <span className="font-mono text-xs text-muted-foreground">{d.agreementNo}</span>
            {tail(d.campusName)}
          </CommandItem>
        ) : null;
      }
      case "users": {
        const d = results.users.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigateUser(d.id, d.username)}>
            <UsersIcon className="text-muted-foreground" />
            <span className="font-medium">{d.nickname}</span>
            <span className="text-xs text-muted-foreground">@{d.username}</span>
            {tail(d.mobile)}
          </CommandItem>
        ) : null;
      }
      case "refunds": {
        const d = results.refunds.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/finance?tab=refunds`)}>
            <RotateCcw className="text-muted-foreground" />
            <span className="font-medium">{d.studentName ?? d.no}</span>
            <span className="font-mono text-xs text-muted-foreground">{d.no}</span>
            {tail(d.campusName)}
          </CommandItem>
        ) : null;
      }
      case "policies": {
        const d = results.policies.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/settings`)}>
            <Percent className="text-muted-foreground" />
            <span className="font-medium">{d.name}</span>
            {tail(d.businessType === "renew" ? "续费" : "招新")}
          </CommandItem>
        ) : null;
      }
      case "skus": {
        const d = results.skus.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/settings`)}>
            <Package className="text-muted-foreground" />
            <span className="font-medium">{d.name ? d.name : `${d.period}课时`}</span>
            <span className="text-xs text-muted-foreground">·{d.courseName}</span>
            {tail()}
          </CommandItem>
        ) : null;
      }
      case "reconciliations": {
        const d = results.reconciliations.find((x) => x.id === bm.id);
        return d ? (
          <CommandItem key={v} value={v} onSelect={() => navigate(`/finance?tab=payments`)}>
            <Banknote className="text-muted-foreground" />
            <span className="font-mono text-xs">{d.no}</span>
            {d.orderNo ? <span className="font-mono text-xs text-muted-foreground">{d.orderNo}</span> : null}
            {tail(d.campusName)}
          </CommandItem>
        ) : null;
      }
      default:
        return null;
    }
  };

  const hasResults = results && results.totalHits > 0;
  const searched = query.trim().length > 0 && !loading && results !== null;
  const displayCap = RESULTS_PER_INDEX * TOTAL_INDEXES;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overflow-hidden p-0 max-w-2xl gap-0">
        <DialogTitle className="sr-only">全局搜索</DialogTitle>
        <DialogDescription className="sr-only">搜索学生、线索、订单、班级、合同、员工、退款、政策、SKU、对账</DialogDescription>
        <Command shouldFilter={false} value={selectedValue} onValueChange={setSelectedValue} className="rounded-lg">
          <CommandInput
            placeholder="搜索学生、线索、订单、班级、合同、员工、退款、政策、SKU、对账..."
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className="max-h-[400px]">
            {loading && (
              <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>搜索中…</span>
              </div>
            )}
            {!loading && error && (
              <div className="flex items-center justify-center gap-2 py-6 text-sm text-destructive">
                <AlertCircle className="h-4 w-4" />
                <span>搜索服务异常，请稍后重试</span>
              </div>
            )}
            {!loading && !error && searched && !hasResults && (
              <CommandEmpty>未找到与 “{query.trim()}” 相关的内容</CommandEmpty>
            )}
            {!loading && !error && !searched && history.length === 0 && (
              <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                <p className="mb-2">支持搜索 10 类实体</p>
                <p className="text-xs">⌘K / Ctrl+K 随时唤起</p>
              </div>
            )}

            {!loading && !error && !searched && history.length > 0 && (
              <CommandGroup
                heading={
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5"><History className="h-3.5 w-3.5" />最近搜索</span>
                    <button
                      type="button"
                      onClick={clearHistory}
                      className="flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
                      data-testid="search-history-clear"
                      aria-label="清空搜索历史"
                    >
                      <Trash2 className="h-3 w-3" /> 清空
                    </button>
                  </div>
                }
              >
                {history.map((h) => (
                  <CommandItem
                    key={h.q}
                    value={`history:${h.q}`}
                    onSelect={() => setQuery(h.q)}
                    data-testid="search-history-item"
                  >
                    <History className="text-muted-foreground" />
                    <span className="font-medium">{h.q}</span>
                    <span className="text-xs text-muted-foreground">{h.hitCount} 条命中</span>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); removeHistory(h.q); }}
                      onMouseDown={(e) => e.preventDefault()}
                      className="ml-auto rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                      data-testid="search-history-remove"
                      aria-label={`删除搜索历史：${h.q}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {!loading && !error && hasResults && (
              <>
                {results.bestMatches.length > 0 && (
                  <CommandGroup
                    heading={
                      <span className="flex items-center gap-1.5 text-foreground/70">
                        <Sparkles className="h-3.5 w-3.5" />最佳匹配
                      </span>
                    }
                  >
                    {results.bestMatches.map(renderBestMatchItem)}
                  </CommandGroup>
                )}

                {renderGroup("students", "学生", results.students, (s: StudentDoc) => (
                  <CommandItem key={s.id} value={`students:${s.id}`}
                    onSelect={() => navigate(`/students/${s.id}`)}>
                    <User className="text-muted-foreground" />
                    <span className="font-medium">{s.name}</span>
                    {s.mobile ? <span className="text-xs text-muted-foreground">{s.mobile}</span> : null}
                    {s.campusName ? <span className="ml-auto text-xs text-muted-foreground">{s.campusName}</span> : null}
                  </CommandItem>
                ))}

                {renderGroup("leads", "线索", results.leads, (l: LeadDoc) => (
                  <CommandItem key={l.id} value={`leads:${l.id}`}
                    onSelect={() => navigate(`/marketing/${l.id}`)}>
                    <Target className="text-muted-foreground" />
                    <span className="font-medium">{l.name}</span>
                    {l.mobile ? <span className="text-xs text-muted-foreground">{l.mobile}</span> : null}
                    {l.campusName ? <span className="ml-auto text-xs text-muted-foreground">{l.campusName}</span> : null}
                  </CommandItem>
                ))}

                {renderGroup("orders", "订单", results.orders, (o: OrderDoc) => (
                  <CommandItem key={o.id} value={`orders:${o.id}`}
                    onSelect={() => navigate(`/orders/${o.id}`)}>
                    <ShoppingCart className="text-muted-foreground" />
                    <span className="font-mono text-xs">{o.no}</span>
                    <span className="font-medium">{o.studentName}</span>
                    {o.campusName ? <span className="ml-auto text-xs text-muted-foreground">{o.campusName}</span> : null}
                  </CommandItem>
                ))}

                {renderGroup("classes", "班级", results.classes, (c: ClassDoc) => (
                  <CommandItem key={c.id} value={`classes:${c.id}`}
                    onSelect={() => navigate(`/classes/${c.id}`)}>
                    <GraduationCap className="text-muted-foreground" />
                    <span className="font-medium">{c.name}</span>
                    {c.no ? <span className="font-mono text-xs text-muted-foreground">{c.no}</span> : null}
                    {c.courseName ? <span className="text-xs text-muted-foreground">·{c.courseName}</span> : null}
                    {c.campusName ? <span className="ml-auto text-xs text-muted-foreground">{c.campusName}</span> : null}
                  </CommandItem>
                ))}

                {renderGroup("agreements", "合同", results.agreements, (a: AgreementDoc) => (
                  <CommandItem key={a.id} value={`agreements:${a.id}`}
                    onSelect={() => navigate(`/orders/${a.orderId}`)}>
                    <FileText className="text-muted-foreground" />
                    <span className="font-mono text-xs">{a.agreementNo}</span>
                    {a.studentName ? <span className="font-medium">{a.studentName}</span> : null}
                    {a.parentMobile ? <span className="text-xs text-muted-foreground">{a.parentMobile}</span> : null}
                    {a.campusName ? <span className="ml-auto text-xs text-muted-foreground">{a.campusName}</span> : null}
                  </CommandItem>
                ))}

                {renderGroup("users", "员工", results.users, (u: UserDoc) => (
                  <CommandItem key={u.id} value={`users:${u.id}`}
                    onSelect={() => navigateUser(u.id, u.username)}>
                    <UsersIcon className="text-muted-foreground" />
                    <span className="font-medium">{u.nickname}</span>
                    <span className="text-xs text-muted-foreground">@{u.username}</span>
                    {u.mobile ? <span className="ml-auto text-xs text-muted-foreground">{u.mobile}</span> : null}
                  </CommandItem>
                ))}

                {renderGroup("refunds", "退款", results.refunds, (r: RefundDoc) => (
                  <CommandItem key={r.id} value={`refunds:${r.id}`}
                    onSelect={() => navigate(`/finance?tab=refunds`)}>
                    <RotateCcw className="text-muted-foreground" />
                    <span className="font-mono text-xs">{r.no}</span>
                    {r.studentName ? <span className="font-medium">{r.studentName}</span> : null}
                    {r.orderNo ? <span className="font-mono text-xs text-muted-foreground">{r.orderNo}</span> : null}
                    {r.campusName ? <span className="ml-auto text-xs text-muted-foreground">{r.campusName}</span> : null}
                  </CommandItem>
                ))}

                {renderGroup("policies", "优惠政策", results.policies, (p: DiscountPolicyDoc) => (
                  <CommandItem key={p.id} value={`policies:${p.id}`}
                    onSelect={() => navigate(`/settings`)}>
                    <Percent className="text-muted-foreground" />
                    <span className="font-medium">{p.name}</span>
                    {p.description ? <span className="text-xs text-muted-foreground truncate max-w-[200px]">{p.description}</span> : null}
                    <span className="ml-auto text-xs text-muted-foreground">{p.businessType === "renew" ? "续费" : "招新"}</span>
                  </CommandItem>
                ))}

                {renderGroup("skus", "课程规格", results.skus, (s: CourseSkuDoc) => (
                  <CommandItem key={s.id} value={`skus:${s.id}`}
                    onSelect={() => navigate(`/settings`)}>
                    <Package className="text-muted-foreground" />
                    <span className="font-medium">{s.name ? s.name : `${s.period}课时`}</span>
                    <span className="text-xs text-muted-foreground">·{s.courseName}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{s.seasonality === "rolling" ? "不分季节" : "分季节"}</span>
                  </CommandItem>
                ))}

                {renderGroup("reconciliations", "对账", results.reconciliations, (r: ReconciliationDoc) => (
                  <CommandItem key={r.id} value={`reconciliations:${r.id}`}
                    onSelect={() => navigate(`/finance?tab=payments`)}>
                    <Banknote className="text-muted-foreground" />
                    <span className="font-mono text-xs">{r.no}</span>
                    {r.orderNo ? <span className="font-mono text-xs text-muted-foreground">{r.orderNo}</span> : null}
                    {r.campusName ? <span className="ml-auto text-xs text-muted-foreground">{r.campusName}</span> : null}
                  </CommandItem>
                ))}
              </>
            )}
          </CommandList>
          <div className="border-t px-3 py-2 text-xs text-muted-foreground flex items-center justify-between">
            <span>↑↓ 选择 · Enter 跳转 · Esc 关闭</span>
            {results ? (
              <span>
                共 {results.totalHits} 条
                {results.totalHits > displayCap ? ` · 展示前 ${displayCap}` : ""}
              </span>
            ) : null}
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

/** 分组渲染辅助 — 空数组不渲染分组（不留空 heading） */
function renderGroup<T extends { id: string }>(
  key: string,
  heading: string,
  items: T[],
  render: (item: T) => React.ReactNode,
) {
  if (!items || items.length === 0) return null;
  return (
    <CommandGroup key={key} heading={heading}>
      {items.map(render)}
    </CommandGroup>
  );
}

/** 全局 ⌘K / Ctrl+K 唤起的 Provider — 放在 dashboard layout 内 */
export function CommandPaletteProvider() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);
  useEffect(() => {
    (window as unknown as { __openCommandPalette?: () => void }).__openCommandPalette = () => setOpen(true);
    return () => {
      delete (window as unknown as { __openCommandPalette?: () => void }).__openCommandPalette;
    };
  }, []);
  // Why: open=false 时整棵 CommandPalette 子树不挂载，避免 Dialog/Command 在
  // dashboard 任意 state 变化时参与 re-render；Dialog 内部 state 由父 open 控制即可。
  return open ? <CommandPalette open={open} onOpenChange={setOpen} /> : null;
}
