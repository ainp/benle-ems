"use client";

// 排课模板列表组件

import { ClassDetail, DOW_NAMES } from "./types";

interface TemplateListProps {
  templates: ClassDetail["templates"];
}

export function TemplateList({ templates }: TemplateListProps) {
  if (templates.length === 0) {
    return <p className="text-center text-muted-foreground py-8">暂无排课模板</p>;
  }

  return (
    <div className="space-y-2">
      {templates.map((t) => (
        <div key={t.id} className="flex items-center justify-between rounded-md bg-muted/50 px-4 py-3">
          <div>
            <p className="text-sm font-medium">
              {DOW_NAMES[t.dayOfWeek]} {t.startTime}-{t.endTime}
            </p>
            <p className="text-xs text-muted-foreground">
              每{t.intervalTimes === 1 ? "" : t.intervalTimes}周一次
              {t.teacher && ` · 主讲: ${t.teacher.nickname}`}
              {t.assistant && ` · 助教: ${t.assistant.nickname}`}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}
