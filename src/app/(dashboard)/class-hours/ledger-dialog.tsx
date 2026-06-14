"use client";

import { History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import type { ClassHourRow, LedgerEntry } from "./types";
import { ENTRY_TYPE_MAP } from "./types";

interface LedgerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ClassHourRow | null;
  entries: LedgerEntry[];
  loading: boolean;
}

// 课时变更日志弹窗
export function LedgerDialog({ open, onOpenChange, target, entries, loading }: LedgerDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            课时变更日志
            {target && (
              <span className="text-sm font-normal text-muted-foreground ml-2">
                {target.student.name} - {target.course?.name || "未知课程"}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>
        {loading ? (
          <p className="text-center text-muted-foreground py-4">加载中...</p>
        ) : entries.length === 0 ? (
          <EmptyState size="sm" icon={History} title="暂无变更记录" />
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => {
              const typeInfo = ENTRY_TYPE_MAP[entry.entryType] || { label: entry.entryType, color: "text-gray-600" };
              return (
                <div key={entry.id} className="flex items-center justify-between rounded-md bg-muted/50 px-4 py-2">
                  <div className="flex items-center gap-3">
                    <Badge variant="secondary">{typeInfo.label}</Badge>
                    <div>
                      <p className="text-sm">{entry.description || "-"}</p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(entry.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className={`text-sm font-medium ${typeInfo.color}`}>
                      {entry.delta > 0 ? "+" : ""}{entry.delta}
                    </p>
                    <p className="text-xs text-muted-foreground">余额: {entry.balanceAfter}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
