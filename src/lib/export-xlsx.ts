/**
 * 报表 .xlsx 导出统一工具（W2.5 起所有报表导出都走这里）。
 *
 * 设计：
 * - exceljs 服务端构建 workbook → 一次性写 buffer → Response stream。
 * - W2 阶段 in-memory 模式：每张报表预期行数 < 10k，足够。
 *   未来如果"按校区年度对账"这种 100k+ 行表上线，再切换 ExcelJS.stream.xlsx.WorkbookWriter。
 * - 文件名 URL 编码：浏览器下载中文文件名稳。
 * - 默认表头加粗 + 自动筛选 + 列宽 16，符合"打开就能看"的财务习惯。
 *
 * 与 plan_reports.md §8 导出子系统对齐。
 */

import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

export interface ExportColumn<T> {
  /** 列 key（用于内部映射） */
  key: string;
  /** 列头中文显示文字 */
  header: string;
  /** 列宽（字符数，默认 16） */
  width?: number;
  /** 自定义渲染：未传则取 row[key] */
  fmt?: (row: T) => string | number | Date | null | undefined;
}

export interface ExportOptions {
  /** Sheet 名（默认 "Sheet1"） */
  sheetName?: string;
  /** 文件名（不含 .xlsx 扩展） */
  filename: string;
  /** 报表元信息（生成时间、范围等），写在表头之前 */
  meta?: Array<{ label: string; value: string }>;
}

/**
 * 构建 .xlsx Buffer 并返回 Response（Next.js App Router 兼容）。
 * 调用方在 route handler 里直接 `return await streamWorkbookToResponse(...)`.
 */
export async function streamWorkbookToResponse<T>(
  rows: T[],
  columns: ExportColumn<T>[],
  opts: ExportOptions,
): Promise<NextResponse> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "EMS Reports";
  wb.created = new Date();

  const sheet = wb.addWorksheet(opts.sheetName ?? "Sheet1");

  // Meta 区（可选）：前几行写"统计周期：xxx / 校区：xxx / 生成时间"
  let dataStartRow = 1;
  if (opts.meta && opts.meta.length > 0) {
    for (const m of opts.meta) {
      sheet.addRow([m.label, m.value]);
    }
    sheet.addRow([]); // 空行分隔
    dataStartRow = opts.meta.length + 2;
  }

  // 列定义
  sheet.columns = columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width ?? 16,
  }));

  // 因为 meta 加了行，columns 设置会把第 1 行当 header；要重定位
  if (dataStartRow > 1) {
    // 把 columns 自动生成的 header 行删掉
    sheet.spliceRows(opts.meta!.length + 1, 1);
    // 重新手动写表头行
    sheet.insertRow(
      dataStartRow,
      columns.map((c) => c.header),
    );
  }

  // 写数据
  for (const row of rows) {
    const obj: Record<string, unknown> = {};
    for (const c of columns) {
      const v = c.fmt ? c.fmt(row) : (row as Record<string, unknown>)[c.key];
      obj[c.key] = v ?? "";
    }
    sheet.addRow(obj);
  }

  // 表头样式 + 自动筛选
  const headerRow = sheet.getRow(dataStartRow);
  headerRow.font = { bold: true };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFF1F5F9" }, // slate-100
  };
  if (rows.length > 0) {
    sheet.autoFilter = {
      from: { row: dataStartRow, column: 1 },
      to: { row: dataStartRow, column: columns.length },
    };
  }

  const buffer = await wb.xlsx.writeBuffer();
  const safeFilename = encodeURIComponent(opts.filename);

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      // RFC 5987 — filename* 支持非 ASCII；保留 filename 兜底
      "Content-Disposition": `attachment; filename="${safeFilename}.xlsx"; filename*=UTF-8''${safeFilename}.xlsx`,
      "Cache-Control": "no-store",
    },
  });
}

/** 金额（分 → 元）渲染助手，配合 column.fmt 使用 */
export function cents(c: number | null | undefined): number {
  return ((c ?? 0) / 100);
}

/** 日期渲染为 yyyy-MM-dd（避免 Excel 序号显示） */
export function ymd(d: Date | null | undefined): string {
  if (!d) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
