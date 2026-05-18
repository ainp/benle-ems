"use client";

import { useEffect, useState, useCallback } from "react";
import { AlertTriangle, Clock, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { StatCard, ExportMenu, ReportDataTable } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import { downloadFromUrl } from "@/lib/export-download";

interface InFlightDetail {
  orderId: string;
  orderNo: string;
  studentName: string | null;
  campusName: string;
  payPrice: number;
  payMethod: string | null;
  subChannel: string | null;
  payTime: string | null;
  agingDays: number;
}

interface InFlightResp {
  summary: {
    total: { count: number; amount: number };
    byMethod: Record<string, { count: number; amount: number; oldestPayTime: string | null }>;
    alertCount: number;
  };
  details: InFlightDetail[];
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
const METHOD_LABEL: Record<string, string> = { offline: "线下转账", wechat: "微信支付", alipay: "支付宝", unknown: "未知" };

export default function InFlightPage() {
  const { campusId } = useCampusStore();
  const [data, setData] = useState<InFlightResp | null>(null);
  const [loading, setLoading] = useState(true);

  const query = campusId ? `?campusId=${campusId}` : "";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/finance/in-flight${query}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  const handleExport = useCallback(async () => {
    await downloadFromUrl(`/api/reports/finance/in-flight/export${query}`, "in-flight.xlsx");
  }, [query]);

  const s = data?.summary;
  const details = data?.details ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">在途资金看板</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Order.status=5 客户已扣款待对账（T+1 结算）；滞留 &gt; 3 天告警（lessons #127）
          </p>
        </div>
        <ExportMenu onExport={handleExport} formats={["xlsx"]} />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="在途总额"
          value={s ? yuan(s.total.amount) : "—"}
          hint={s ? `${s.total.count} 单` : ""}
          icon={Wallet}
          loading={loading}
        />
        <StatCard
          label="滞留 &gt; 3 天"
          value={s ? `${s.alertCount}` : "—"}
          unit="单"
          hint={s && s.alertCount > 0 ? "需财务及时跟进" : "全部正常"}
          icon={AlertTriangle}
          loading={loading}
        />
        <StatCard
          label="平均滞留天数"
          value={
            details.length > 0
              ? (details.reduce((a, b) => a + b.agingDays, 0) / details.length).toFixed(1)
              : "—"
          }
          unit="天"
          icon={Clock}
          loading={loading}
        />
      </div>

      <div>
        <h2 className="text-base font-medium mb-3">明细列表</h2>
        <ReportDataTable<InFlightDetail>
          rows={details}
          columns={[
            { key: "orderNo", label: "订单号" },
            { key: "studentName", label: "学生", render: (r) => r.studentName ?? "-" },
            { key: "campusName", label: "校区" },
            { key: "payPrice", label: "金额", render: (r) => yuan(r.payPrice), className: "text-right tabular-nums" },
            { key: "payMethod", label: "支付方式", render: (r) => METHOD_LABEL[r.payMethod ?? "unknown"] ?? r.payMethod },
            { key: "payTime", label: "支付时间", render: (r) => r.payTime?.replace("T", " ").slice(0, 16) ?? "-" },
            {
              key: "agingDays",
              label: "滞留",
              render: (r) => (
                <Badge variant={r.agingDays > 3 ? "destructive" : "secondary"}>
                  {r.agingDays} 天
                </Badge>
              ),
            },
          ]}
          loading={loading}
          emptyText="暂无在途订单"
        />
      </div>
    </div>
  );
}
