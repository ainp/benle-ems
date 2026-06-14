"use client";

import { useEffect, useState, useCallback } from "react";
import { BarChart3 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useCampusStore } from "@/hooks/use-campus";
import { formatMoney } from "@/lib/money";

interface DashboardStats {
  leadCount: number; studentCount: number; orderCount: number;
  paidOrderCount: number; // v3 客户视角：已付款（含 status=5/10/20）
  inFlightOrderCount: number; inFlightAmount: number; // v3 在途资金（status=5）
  reconciledOrderCount: number; // v3 已对账订单数
  totalRevenue: number; // v3 已对账营收（status=10/20）
  classCount: number; scheduleCount: number; attendanceCount: number;
  totalPeriod: number; periodRemains: number; totalTuition: number; tuitionRemains: number;
  refundCount: number; refundAmount: number;
  depositRevenueCount: number; depositRevenue: number;
  deferredRevenue: number; earnedRevenue: number; goodsRevenue: number; confirmedRevenue: number;
}
interface RemedialStats {
  total: number; pending: number; completed: number; cancelled: number; completionRate: number;
}
interface ReportData {
  dashboard: DashboardStats;
  leadFunnel: { stage: number; count: number }[];
  orderStatus: { status: number; count: number; totalAmount: number }[];
  attendance: { status: number; count: number }[];
  remedialStats: RemedialStats;
}

const leadStageMap: Record<number, string> = {
  0: "未跟进", 1: "初次沟通", 2: "需求确认", 3: "方案报价",
  4: "协商谈判", 5: "到访体验", 6: "已转化", 7: "已流失",
};
const orderStatusMap: Record<number, string> = { 0: "待支付", 5: "已支付待对账", 10: "已对账", 20: "已完成", 30: "已取消" };
const attendanceStatusMap: Record<number, string> = { 1: "到课", 2: "迟到", 3: "请假", 4: "缺课" };

// ========== 主页面 ==========

export default function ReportsPage() {
  const { campusId } = useCampusStore();
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReports = useCallback(() => {
    if (!campusId) return;
    setLoading(true);
    fetch(`/api/reports?campusId=${campusId}`)
      .then((r) => r.json())
      .then((json) => {
        if (json.success) setData(json.data);
      })
      .finally(() => setLoading(false));
  }, [campusId]);

  useEffect(() => { loadReports(); }, [loadReports]);

  if (loading && !data) return <p className="text-center text-muted-foreground py-16">加载中...</p>;
  if (!data) return <p className="text-center text-destructive py-16">加载失败</p>;

  const d = data.dashboard;
  const conversionRate = d.leadCount > 0 ? ((d.paidOrderCount / d.leadCount) * 100).toFixed(1) : "0";
  const consumeRate = d.totalPeriod > 0 ? (((d.totalPeriod - d.periodRemains) / d.totalPeriod) * 100).toFixed(1) : "0";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">数据报表</h1>
        <p className="mt-1 text-sm text-muted-foreground">销售、教务和财务数据概览</p>
      </div>

      {/* 核心指标卡片（v3：已付款=客户视角含在途，已对账=财务视角）*/}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="线索总数" value={d.leadCount} />
        <StatCard title="学生总数" value={d.studentCount} />
        <StatCard
          title="订单总数"
          value={d.orderCount}
          sub={
            d.inFlightOrderCount > 0
              ? `已付款 ${d.paidOrderCount}（含 ${d.inFlightOrderCount} 在途）`
              : `已付款 ${d.paidOrderCount} 单`
          }
        />
        <StatCard title="成交转化率" value={`${conversionRate}%`} sub="已付款订单 / 线索" />
      </div>

      {/* 收入构成（按会计口径） */}
      <div>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">收入构成（会计口径）</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard title="预收入" value={formatMoney(d.deferredRevenue)} sub="未消耗课时费" />
          <StatCard title="真实收入（课时）" value={formatMoney(d.earnedRevenue)} sub="已消耗课时对应学费" />
          <StatCard title="教材收入" value={formatMoney(d.goodsRevenue)} sub="收款即确认" />
          <StatCard title="已确认收入合计" value={formatMoney(d.confirmedRevenue)} sub="真实课时 + 教材" />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="已对账营收"
          value={`¥${formatMoney(d.totalRevenue)}`}
          sub={`${d.reconciledOrderCount} 单（已落银行账户）`}
        />
        {d.inFlightOrderCount > 0 && (
          <StatCard
            title="在途资金"
            value={`¥${formatMoney(d.inFlightAmount)}`}
            sub={`${d.inFlightOrderCount} 单 · T+1 结算中`}
          />
        )}
        <StatCard title="定金收入" value={`¥${formatMoney(d.depositRevenue)}`} sub={`${d.depositRevenueCount} 笔`} />
        <StatCard title="退款金额" value={`¥${formatMoney(d.refundAmount)}`} sub={`${d.refundCount} 笔`} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="班级数" value={d.classCount} />
        <StatCard title="排课数" value={d.scheduleCount} />
        <StatCard title="考勤总数" value={d.attendanceCount} />
        <StatCard title="课时消耗率" value={`${consumeRate}%`} sub={`已消耗 ${d.totalPeriod - d.periodRemains} / ${d.totalPeriod}`} />
      </div>

      {/* 详细数据表格 */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* 线索漏斗 */}
        <Card>
          <CardHeader><CardTitle className="text-base">线索跟进阶段分布</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>阶段</TableHead>
                  <TableHead className="text-right">数量</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.leadFunnel.map((item) => (
                  <TableRow key={item.stage}>
                    <TableCell>{leadStageMap[item.stage] ?? `阶段${item.stage}`}</TableCell>
                    <TableCell className="text-right font-medium">{item.count}</TableCell>
                  </TableRow>
                ))}
                {data.leadFunnel.length === 0 && (
                  <TableRow><TableCell colSpan={2} className="p-0"><EmptyState size="sm" icon={BarChart3} title="暂无数据" /></TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* 订单状态 */}
        <Card>
          <CardHeader><CardTitle className="text-base">订单状态分布</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">数量</TableHead>
                  <TableHead className="text-right">金额</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.orderStatus.map((item) => (
                  <TableRow key={item.status}>
                    <TableCell>{orderStatusMap[item.status] ?? `状态${item.status}`}</TableCell>
                    <TableCell className="text-right font-medium">{item.count}</TableCell>
                    <TableCell className="text-right">¥{formatMoney(item.totalAmount)}</TableCell>
                  </TableRow>
                ))}
                {data.orderStatus.length === 0 && (
                  <TableRow><TableCell colSpan={3} className="p-0"><EmptyState size="sm" icon={BarChart3} title="暂无数据" /></TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* 考勤统计 */}
        <Card>
          <CardHeader><CardTitle className="text-base">考勤状态分布</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">次数</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.attendance.map((item) => (
                  <TableRow key={item.status}>
                    <TableCell>{attendanceStatusMap[item.status] ?? `状态${item.status}`}</TableCell>
                    <TableCell className="text-right font-medium">{item.count}</TableCell>
                  </TableRow>
                ))}
                {data.attendance.length === 0 && (
                  <TableRow><TableCell colSpan={2} className="p-0"><EmptyState size="sm" icon={BarChart3} title="暂无数据" /></TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {/* 补课统计 */}
      {data.remedialStats && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard title="补课总安排" value={data.remedialStats.total} />
          <StatCard title="待补课" value={data.remedialStats.pending} />
          <StatCard title="已完成" value={data.remedialStats.completed} />
          <StatCard title="已取消" value={data.remedialStats.cancelled} />
          <StatCard title="补课完成率" value={`${data.remedialStats.completionRate}%`} />
        </div>
      )}
    </div>
  );
}

function StatCard({ title, value, sub }: { title: string; value: string | number; sub?: string }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-sm text-muted-foreground">{title}</p>
        <p className="mt-1 text-2xl font-semibold">{value}</p>
        {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}
