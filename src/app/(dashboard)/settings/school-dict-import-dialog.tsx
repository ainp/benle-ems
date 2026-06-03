"use client";

import { useState, useRef, useId } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import * as XLSX from "xlsx";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

type ImportRow = { name: string; level: string; city: string; district: string; address?: string };
type ImportResult = { inserted: number; skipped: number; errors: string[] };

const VALID_SHEETS = ["幼儿园", "小学", "初中"];

export function SchoolDictImportDialog({ open, onOpenChange, onSuccess }: Props) {
  const [importData, setImportData] = useState<ImportRow[]>([]);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [pickedName, setPickedName] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileInputId = useId();

  function handleClose() {
    setImportData([]);
    setImportResult(null);
    setPickedName("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    onOpenChange(false);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPickedName(file.name);
    setImportResult(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const rows: ImportRow[] = [];

      for (const sheetName of wb.SheetNames) {
        if (!VALID_SHEETS.includes(sheetName)) continue;
        const level = sheetName; // Sheet 名即 level
        const data = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[sheetName], { header: 1 });
        // 跳过表头（第1行），从第2行开始解析数据
        for (let i = 1; i < data.length; i++) {
          const row = data[i];
          if (!row || !row[1]) continue; // 学校名称为空则跳过
          const city = String(row[0] || "").trim();
          const name = String(row[1] || "").trim();
          const district = String(row[2] || "").trim();
          const address = String(row[3] || "").trim() || undefined;
          if (!city || !name || !district) continue;
          rows.push({ name, level, city, district, address });
        }
      }

      if (rows.length === 0) {
        toast.error("未解析到有效数据。请确保 Sheet 名为「幼儿园」「小学」「初中」，且列顺序为：城市、学校名称、所属区划、学校地址");
        return;
      }
      // 列错位检测（2026-06-02）：城市列出现学校名/表头特征词 → Excel 列顺序错或含表头行，拒绝并提示
      const misplaced = rows.find((r) => /学校|幼儿园|小学|初中|中学|高中|机构名称|办学类型/.test(r.city));
      if (misplaced) {
        toast.error(`检测到列错位：城市列出现「${misplaced.city}」。请确保列顺序为：城市、学校名称、所属区划、学校地址`);
        return;
      }
      setImportData(rows);
    } catch {
      toast.error("文件解析失败，请确认为 .xlsx 格式");
    }
  }

  async function handleImport() {
    if (importData.length === 0) { toast.error("无数据可导入"); return; }
    setImporting(true);
    try {
      const res = await fetch("/api/school-dicts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ _action: "import", rows: importData }),
      });
      const json = await res.json();
      if (json.success) { setImportResult(json.data); onSuccess(); }
      else toast.error(json.error?.message || "导入失败");
    } catch {
      toast.error("导入失败");
    } finally {
      setImporting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) handleClose(); else onOpenChange(o); }}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader><DialogTitle>导入学校字典</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            请上传 .xlsx 文件，包含 3 个 Sheet（幼儿园 / 小学 / 初中），每个 Sheet 列顺序为：城市、学校名称、所属区划、学校地址。可先
            <a href="/api/school-dicts/template" download="学校字典模板.xlsx" className="text-primary underline mx-1">下载模板</a>
            查看格式。
          </p>
          {/* hidden input + label 关联：用户点 label，浏览器原生 fire file picker，无 JS 中转 */}
          <input
            ref={fileInputRef}
            id={fileInputId}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={handleFileUpload}
          />
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" asChild>
              <label htmlFor={fileInputId} className="cursor-pointer">
                <Upload className="w-4 h-4 mr-1.5" />选择 .xlsx 文件
              </label>
            </Button>
            <span className="text-sm text-muted-foreground truncate">
              {pickedName || "未选择任何文件"}
            </span>
          </div>
          {importData.length > 0 && !importResult && (
            <div className="space-y-2">
              <p className="text-sm">预览前 5 条（共 {importData.length} 条）：</p>
              <div className="rounded-md border text-xs max-h-32 overflow-y-auto">
                <table className="w-full">
                  <thead className="bg-muted">
                    <tr><th className="px-2 py-1 text-left">城市</th><th className="px-2 py-1 text-left">名称</th><th className="px-2 py-1">类型</th><th className="px-2 py-1">区划</th></tr>
                  </thead>
                  <tbody>
                    {importData.slice(0, 5).map((r, i) => (
                      <tr key={i} className="border-t">
                        <td className="px-2 py-1">{r.city}</td>
                        <td className="px-2 py-1">{r.name}</td>
                        <td className="px-2 py-1">{r.level}</td>
                        <td className="px-2 py-1">{r.district}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {importResult && (
            <div className="space-y-1">
              <p className="text-sm font-medium">导入完成</p>
              <p className="text-sm text-green-600">新增：{importResult.inserted} 条</p>
              <p className="text-sm text-muted-foreground">跳过（重复）：{importResult.skipped} 条</p>
              {importResult.errors.length > 0 && (
                <p className="text-sm text-destructive">失败：{importResult.errors.length} 条</p>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleClose}>关闭</Button>
          {importData.length > 0 && !importResult && (
            <Button onClick={handleImport} disabled={importing}>
              {importing ? "导入中..." : `导入 ${importData.length} 条`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
