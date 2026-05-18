"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ExportFormat, ExportMenuProps } from "./types";

const LABELS: Record<ExportFormat, string> = {
  csv: "CSV (.csv)",
  xlsx: "Excel (.xlsx)",
  pdf: "PDF (.pdf)",
};

const DEFAULT_FORMATS: ExportFormat[] = ["csv", "xlsx", "pdf"];

export function ExportMenu({ onExport, formats = DEFAULT_FORMATS, disabled }: ExportMenuProps) {
  const [busy, setBusy] = useState<ExportFormat | null>(null);

  const handle = async (fmt: ExportFormat) => {
    setBusy(fmt);
    try {
      await onExport(fmt);
    } finally {
      setBusy(null);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled || busy !== null}>
          <Download className="mr-1 size-4" />
          {busy ? `导出中...` : "导出"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {formats.map((fmt) => (
          <DropdownMenuItem key={fmt} onClick={() => handle(fmt)} disabled={busy !== null}>
            {LABELS[fmt]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
