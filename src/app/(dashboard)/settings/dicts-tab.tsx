"use client";
import { List } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Tabs, TabsContent, TabsList, TabsTrigger,
} from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { usePaginatedFetch } from "@/hooks/use-fetch";
import type { DictRow } from "./settings-types";
import { SchoolDictSection } from "./school-dict-section";

export function DictsTab() {
  const [subTab, setSubTab] = useState("general");

  return (
    <div className="h-full flex flex-col gap-4">
      <Tabs value={subTab} onValueChange={setSubTab} className="flex-1 min-h-0 flex flex-col">
        <TabsList className="shrink-0">
          <TabsTrigger value="general">通用字典</TabsTrigger>
          <TabsTrigger value="school-dict">学校字典</TabsTrigger>
        </TabsList>
        <TabsContent value="general" className="flex-1 min-h-0"><GeneralDictsSection /></TabsContent>
        <TabsContent value="school-dict" className="flex-1 min-h-0"><SchoolDictSection /></TabsContent>
      </Tabs>
    </div>
  );
}

function GeneralDictsSection() {
  const { data: dicts, total, loading, fetchData } = usePaginatedFetch<DictRow>();
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState("");

  const loadDicts = useCallback(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (typeFilter) params.set("type", typeFilter);
    fetchData(`/api/dictionaries?${params}`);
  }, [page, typeFilter, fetchData]);

  useEffect(() => { loadDicts(); }, [loadDicts]);

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex items-center gap-3">
        <Input placeholder="按字典类型筛选..." value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && loadDicts()} className="max-w-xs" />
        <p className="text-sm text-muted-foreground">共 {total} 条</p>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>字典类型</TableHead>
                <TableHead>标签</TableHead>
                <TableHead>值</TableHead>
                <TableHead>排序</TableHead>
                <TableHead>状态</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dicts.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="p-0"><EmptyState size="sm" icon={List} title="暂无数据" /></TableCell></TableRow>
              ) : dicts.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="font-mono text-xs">{d.dictType}</TableCell>
                  <TableCell className="font-medium">{d.label}</TableCell>
                  <TableCell className="font-mono text-xs">{d.value}</TableCell>
                  <TableCell>{d.sort}</TableCell>
                  <TableCell>
                    <Badge variant={d.status === 1 ? "default" : "secondary"}>
                      {d.status === 1 ? "启用" : "停用"}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {total > 20 && (
        <div className="shrink-0 flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)} onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      )}
    </div>
  );
}
