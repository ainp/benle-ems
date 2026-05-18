/**
 * W2.5 .xlsx 导出烟测（**临时路由，W2 全部报表落地后删除**）。
 *
 * GET /api/admin/xlsx-smoke — 仅 super_admin（settings:write 收紧）。
 * 触发 streamWorkbookToResponse 生成包含 5 行假数据的 .xlsx，验证下载链路。
 */

import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { streamWorkbookToResponse, cents, ymd } from "@/lib/export-xlsx";

interface SmokeRow {
  campusName: string;
  date: Date;
  revenueCents: number;
  orderCount: number;
}

async function handleGet(_req: NextRequest, ctx: AuthContext) {
  if (!ctx.isSuperAdmin) {
    return NextResponse.json(
      { success: false, error: "FORBIDDEN", message: "仅 super_admin 可触发烟测" },
      { status: 403 },
    );
  }
  const rows: SmokeRow[] = [
    { campusName: "朝阳印象城校区", date: new Date(2026, 4, 17), revenueCents: 12850000, orderCount: 12 },
    { campusName: "斗门珠峰校区", date: new Date(2026, 4, 17), revenueCents: 8400000, orderCount: 7 },
    { campusName: "海珠万达校区", date: new Date(2026, 4, 17), revenueCents: 6320000, orderCount: 5 },
    { campusName: "番禺市桥校区", date: new Date(2026, 4, 17), revenueCents: 4950000, orderCount: 4 },
    { campusName: "增城新塘校区", date: new Date(2026, 4, 17), revenueCents: 3680000, orderCount: 3 },
  ];

  return streamWorkbookToResponse<SmokeRow>(
    rows,
    [
      { key: "campusName", header: "校区", width: 20 },
      { key: "date", header: "日期", width: 12, fmt: (r) => ymd(r.date) },
      { key: "revenueCents", header: "营收（元）", width: 14, fmt: (r) => cents(r.revenueCents) },
      { key: "orderCount", header: "订单数", width: 10 },
    ],
    {
      sheetName: "营收烟测",
      filename: `xlsx-smoke-${ymd(new Date())}`,
      meta: [
        { label: "报表名称", value: "W2.5 xlsx 导出烟测" },
        { label: "生成时间", value: new Date().toISOString() },
      ],
    },
  );
}

export const GET = withAuth(handleGet, { permission: "settings:write" });
