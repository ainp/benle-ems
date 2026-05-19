"use client";

import Link from "next/link";
import {
  AlertCircle, BarChart3, BookOpen, Briefcase, CalendarDays,
  CircleDollarSign, Clock, FileSpreadsheet, Filter, GitMerge,
  Layers, Repeat, ShieldAlert, TrendingUp, Trophy, UserPlus, Users,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";

interface ReportLink {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  desc: string;
}

interface ReportGroup {
  key: string;
  title: string;
  permission: string;
  description: string;
  links: ReportLink[];
}

const GROUPS: ReportGroup[] = [
  {
    key: "finance",
    title: "财务报表",
    permission: "reports.finance:read",
    description: "营收 / 对账 / 退款 / 在途资金 — 财务对账场景",
    links: [
      { title: "营收日报", href: "/reports/finance", icon: CircleDollarSign, desc: "5 KPI + 校区横向对比" },
      { title: "在途资金看板", href: "/reports/finance/in-flight", icon: Clock, desc: "T+1 结算中 + 滞留告警" },
      { title: "月度对账", href: "/reports/finance/monthly", icon: FileSpreadsheet, desc: "微信/支付宝/线下拆分" },
      { title: "退款分析", href: "/reports/finance/refund", icon: Filter, desc: "7 类 refundType + 漏斗" },
    ],
  },
  {
    key: "sales",
    title: "销售报表",
    permission: "reports.sales:read",
    description: "线索漏斗 / 业绩榜 / 续费率 / 到访转化 — 销售视角",
    links: [
      { title: "我的工作台", href: "/reports/sales", icon: BarChart3, desc: "今日待跟进 / 到访 / 本月业绩" },
      { title: "线索漏斗", href: "/reports/sales/funnel", icon: GitMerge, desc: "8 阶段分布 + 转化率" },
      { title: "业绩榜", href: "/reports/sales/leaderboard", icon: Trophy, desc: "销售个人 PK + ARPU" },
      { title: "续费率分析", href: "/reports/sales/renew", icon: Repeat, desc: "订单/学生维度续费率" },
      { title: "到访转化", href: "/reports/sales/visit-conversion", icon: UserPlus, desc: "30 天窗口 + 平均转化天数" },
    ],
  },
  {
    key: "teaching",
    title: "教务报表",
    permission: "reports.teaching:read",
    description: "我的班级 / 出勤热力 — 教师工作台",
    links: [
      { title: "教师工作台", href: "/reports/teaching", icon: BookOpen, desc: "今日点名 / 本周课次 / 待批作业" },
      { title: "出勤热力图", href: "/reports/teaching/attendance", icon: CalendarDays, desc: "按日聚合出勤率" },
      { title: "教师人效", href: "/reports/teaching/efficiency", icon: Briefcase, desc: "排课 / 课时 / 覆盖学生 / 待批作业" },
    ],
  },
  {
    key: "exec",
    title: "高管报表",
    permission: "reports.exec:read",
    description: "CEO 视角：公司大盘 / 校区对比 / 收入时间线 / 异常告警 / PDF 周报",
    links: [
      { title: "公司大盘", href: "/reports/exec", icon: Briefcase, desc: "6 跨域 KPI + 每日营收趋势" },
      { title: "校区对比矩阵", href: "/reports/exec/campus-matrix", icon: Layers, desc: "所有校区 × 6 KPI" },
      { title: "收入时间线", href: "/reports/exec/revenue-timeline", icon: TrendingUp, desc: "按月真实收入累计" },
      { title: "对账异常台账", href: "/reports/exec/anomalies", icon: ShieldAlert, desc: "三出口分流统计" },
      { title: "学员资产负债表", href: "/reports/exec/balance-sheet", icon: Layers, desc: "校区汇总预收/真实收入/退费/ARPU" },
      { title: "PDF 经营周报", href: "/api/reports/exec/weekly-pdf", icon: FileSpreadsheet, desc: "默认上周；生成需 1-2 秒，请稍候" },
      { title: "PDF 经营月报", href: "/api/reports/exec/monthly-pdf", icon: FileSpreadsheet, desc: "默认上月（自然月）；含同比/环比对比；生成需 1-2 秒" },
      { title: "PDF 经营年报", href: "/api/reports/exec/yearly-pdf", icon: FileSpreadsheet, desc: "默认去年（自然年）；含 12 个月趋势；生成需 1-2 秒" },
    ],
  },
];

const LEGACY_LINK: ReportLink = {
  title: "老总览（兼容）",
  href: "/reports/legacy",
  icon: Users,
  desc: "v1 老版报表页（建议改用上面新报表）",
};

export default function ReportsHubPage() {
  const { can, status } = useAuth();
  if (status === "loading") {
    return <p className="text-center text-muted-foreground py-16">加载中...</p>;
  }
  const visibleGroups = GROUPS.filter((g) => can(g.permission));
  const showLegacy = can("reports:read");

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">报表中心</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          根据你的角色和权限展示可访问报表（共 {visibleGroups.reduce((n, g) => n + g.links.length, 0)} 张）
        </p>
      </div>

      {visibleGroups.length === 0 && (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <AlertCircle className="size-8 mx-auto mb-3" />
            <p>当前角色未授权访问任何报表。</p>
            <p className="text-xs mt-2">联系超级管理员配置 reports.* 权限</p>
          </CardContent>
        </Card>
      )}

      {visibleGroups.map((group) => (
        <section key={group.key} className="space-y-3">
          <div>
            <h2 className="text-base font-medium">{group.title}</h2>
            <p className="text-xs text-muted-foreground">{group.description}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {group.links.map((link) => {
              const isApi = link.href.startsWith("/api/");
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  {...(isApi ? { target: "_blank", rel: "noopener" } : {})}
                >
                  <Card className={cn("hover:shadow-md transition-shadow cursor-pointer h-full")}>
                    <CardContent className="flex items-start gap-3 p-4">
                      <div className="rounded-md bg-muted p-2 mt-0.5">
                        <link.icon className="size-4 text-muted-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm">{link.title}</p>
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{link.desc}</p>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              );
            })}
          </div>
        </section>
      ))}

      {showLegacy && (
        <section className="space-y-3 pt-6 border-t">
          <p className="text-xs text-muted-foreground">兼容入口</p>
          <Link href={LEGACY_LINK.href}>
            <Card className="hover:shadow-md transition-shadow cursor-pointer max-w-md">
              <CardContent className="flex items-start gap-3 p-4">
                <div className="rounded-md bg-muted p-2 mt-0.5">
                  <LEGACY_LINK.icon className="size-4 text-muted-foreground" />
                </div>
                <div className="flex-1">
                  <p className="font-medium text-sm">{LEGACY_LINK.title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{LEGACY_LINK.desc}</p>
                </div>
              </CardContent>
            </Card>
          </Link>
        </section>
      )}
    </div>
  );
}
