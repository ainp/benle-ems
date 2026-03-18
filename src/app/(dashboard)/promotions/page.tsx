"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { usePaginatedFetch } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import {
  Combination, CouponTemplate, PromotionCode,
  combinationStatusMap, codeStatusMap, concessionLabel,
} from "./promotions-types";
import { PromotionCodeBatchDialog } from "./promotions-code-batch-dialog";

export default function PromotionsPage() {
  const { campusId } = useCampusStore();
  const [tab, setTab] = useState("combinations");
  const { data: combinations, total: combTotal, loading: combLoading, fetchData: fetchCombinations } = usePaginatedFetch<Combination>();
  const [combPage, setCombPage] = useState(1);
  const { data: templates, total: tplTotal, loading: tplLoading, fetchData: fetchTemplates } = usePaginatedFetch<CouponTemplate>();
  const [tplPage, setTplPage] = useState(1);
  const { data: codes, total: codeTotal, loading: codeLoading, fetchData: fetchCodes } = usePaginatedFetch<PromotionCode>();
  const [codePage, setCodePage] = useState(1);
  const [batchOpen, setBatchOpen] = useState(false);

  const loadCombinations = useCallback(() => {
    if (!campusId) return;
    fetchCombinations(`/api/combinations?page=${combPage}&pageSize=20&campusId=${campusId}`);
  }, [campusId, combPage, fetchCombinations]);
  const loadTemplates = useCallback(() => {
    if (!campusId) return;
    fetchTemplates(`/api/coupon-templates?page=${tplPage}&pageSize=20&campusId=${campusId}`);
  }, [campusId, tplPage, fetchTemplates]);
  const loadCodes = useCallback(() => {
    if (!campusId) return;
    fetchCodes(`/api/promotion-codes?page=${codePage}&pageSize=20&campusId=${campusId}`);
  }, [campusId, codePage, fetchCodes]);

  useEffect(() => {
    if (tab === "combinations") loadCombinations();
    if (tab === "coupons") loadTemplates();
    if (tab === "codes") loadCodes();
  }, [tab, loadCombinations, loadTemplates, loadCodes]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">优惠管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">组合优惠、优惠券和优惠码</p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="combinations">组合优惠</TabsTrigger>
          <TabsTrigger value="coupons">优惠券模板</TabsTrigger>
          <TabsTrigger value="codes">优惠码</TabsTrigger>
        </TabsList>

        {/* ===== 组合优惠 ===== */}
        <TabsContent value="combinations" className="space-y-4">
          {combLoading ? (
            <p className="text-center text-muted-foreground py-8">加载中...</p>
          ) : combinations.length === 0 ? (
            <p className="text-center text-muted-foreground py-16">暂无组合优惠</p>
          ) : (
            <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>名称</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>可叠加</TableHead>
                    <TableHead>SKU 数量</TableHead>
                    <TableHead>有效期</TableHead>
                    <TableHead>创建时间</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {combinations.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell>{combinationStatusMap[c.status] ?? c.status}</TableCell>
                      <TableCell>{c.allowParallel ? "是" : "否"}</TableCell>
                      <TableCell>{c.skus?.length ?? 0}</TableCell>
                      <TableCell>
                        {c.startTime && c.endTime
                          ? `${new Date(c.startTime).toLocaleDateString()} ~ ${new Date(c.endTime).toLocaleDateString()}`
                          : "长期"}
                      </TableCell>
                      <TableCell>{new Date(c.createdAt).toLocaleDateString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {combTotal > 20 && (
            <div className="flex justify-center gap-2">
              <Button variant="outline" size="sm" disabled={combPage <= 1} onClick={() => setCombPage((p) => p - 1)}>上一页</Button>
              <span className="text-sm text-muted-foreground leading-8">{combPage} / {Math.ceil(combTotal / 20)}</span>
              <Button variant="outline" size="sm" disabled={combPage >= Math.ceil(combTotal / 20)} onClick={() => setCombPage((p) => p + 1)}>下一页</Button>
            </div>
          )}
        </TabsContent>

        {/* ===== 优惠券模板 ===== */}
        <TabsContent value="coupons" className="space-y-4">
          {tplLoading ? (
            <p className="text-center text-muted-foreground py-8">加载中...</p>
          ) : templates.length === 0 ? (
            <p className="text-center text-muted-foreground py-16">暂无优惠券模板</p>
          ) : (
            <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>名称</TableHead>
                    <TableHead>描述</TableHead>
                    <TableHead>有效期类型</TableHead>
                    <TableHead>优惠方式</TableHead>
                    <TableHead>创建时间</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {templates.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-medium">{t.name}</TableCell>
                      <TableCell className="max-w-48 truncate">{t.description ?? "-"}</TableCell>
                      <TableCell>{t.lifespanType === 1 ? "固定日期" : "领取后N天"}</TableCell>
                      <TableCell>{concessionLabel(t.concessionType, t.deductAmount, t.discount)}</TableCell>
                      <TableCell>{new Date(t.createdAt).toLocaleDateString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {tplTotal > 20 && (
            <div className="flex justify-center gap-2">
              <Button variant="outline" size="sm" disabled={tplPage <= 1} onClick={() => setTplPage((p) => p - 1)}>上一页</Button>
              <span className="text-sm text-muted-foreground leading-8">{tplPage} / {Math.ceil(tplTotal / 20)}</span>
              <Button variant="outline" size="sm" disabled={tplPage >= Math.ceil(tplTotal / 20)} onClick={() => setTplPage((p) => p + 1)}>下一页</Button>
            </div>
          )}
        </TabsContent>

        {/* ===== 优惠码 ===== */}
        <TabsContent value="codes" className="space-y-4">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setBatchOpen(true)}>批量生成</Button>
          </div>
          {codeLoading ? (
            <p className="text-center text-muted-foreground py-8">加载中...</p>
          ) : codes.length === 0 ? (
            <p className="text-center text-muted-foreground py-16">暂无优惠码</p>
          ) : (
            <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>优惠码</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>优惠方式</TableHead>
                    <TableHead>批次</TableHead>
                    <TableHead>有效期</TableHead>
                    <TableHead>使用时间</TableHead>
                    <TableHead>创建时间</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {codes.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-mono font-medium">{c.code}</TableCell>
                      <TableCell>{codeStatusMap[c.status] ?? c.status}</TableCell>
                      <TableCell>{concessionLabel(c.concessionType, c.deductAmount, c.discount)}</TableCell>
                      <TableCell className="max-w-24 truncate text-xs">{c.batchId}</TableCell>
                      <TableCell>{c.endDate ? new Date(c.endDate).toLocaleDateString() : "长期"}</TableCell>
                      <TableCell>{c.usedAt ? new Date(c.usedAt).toLocaleDateString() : "-"}</TableCell>
                      <TableCell>{new Date(c.createdAt).toLocaleDateString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {codeTotal > 20 && (
            <div className="flex justify-center gap-2">
              <Button variant="outline" size="sm" disabled={codePage <= 1} onClick={() => setCodePage((p) => p - 1)}>上一页</Button>
              <span className="text-sm text-muted-foreground leading-8">{codePage} / {Math.ceil(codeTotal / 20)}</span>
              <Button variant="outline" size="sm" disabled={codePage >= Math.ceil(codeTotal / 20)} onClick={() => setCodePage((p) => p + 1)}>下一页</Button>
            </div>
          )}
        </TabsContent>
      </Tabs>
      <PromotionCodeBatchDialog open={batchOpen} onOpenChange={setBatchOpen} onSuccess={loadCodes} />
    </div>
  );
}
