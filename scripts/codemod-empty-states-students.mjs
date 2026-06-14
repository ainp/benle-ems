#!/usr/bin/env node
/**
 * 档2 Batch2 — students/[id] 明细 tab 空态 codemod。
 * 仅转活文件（tab-lead/tab-deposits/tab-attendance/tab-orders/tab-badges 为 0 引用死文件，跳过）。
 * 只读明细，不给 CTA（创建入口不在此）；size=sm，语义图标。
 */
import { readFileSync, writeFileSync } from "node:fs";

const B = "src/app/(dashboard)/students/[id]";

const JOBS = [
  { file: "page.tsx", icons: ["Target"], search: `<p className="py-8 text-center text-muted-foreground">暂无关联线索</p>`, replace: `<EmptyState size="sm" icon={Target} title="暂无关联线索" />` },
  { file: "page.tsx", icons: ["Award"], search: `<p className="py-8 text-center text-muted-foreground">暂无勋章记录</p>`, replace: `<EmptyState size="sm" icon={Award} title="暂无勋章记录" />` },
  { file: "student-deposits-tab.tsx", icons: ["Coins"], search: `<p className="py-4 text-center text-muted-foreground">暂无定金记录</p>`, replace: `<EmptyState size="sm" icon={Coins} title="暂无定金记录" />` },
  { file: "student-orders-tab.tsx", icons: ["Receipt"], search: `<p className="py-8 text-center text-muted-foreground">暂无订单记录</p>`, replace: `<EmptyState size="sm" icon={Receipt} title="暂无订单记录" />` },
  { file: "student-attendance-tab.tsx", icons: ["ClipboardCheck"], search: `<p className="py-8 text-center text-muted-foreground">暂无考勤记录</p>`, replace: `<EmptyState size="sm" icon={ClipboardCheck} title="暂无考勤记录" />` },
  { file: "tab-class-hours.tsx", icons: ["Clock"], search: `<p className="py-8 text-center text-muted-foreground">暂无课时记录</p>`, replace: `<EmptyState size="sm" icon={Clock} title="暂无课时记录" />` },
];

function ensureLucide(src, icons) {
  const re = /import\s*\{([^}]*)\}\s*from\s*["']lucide-react["'];/;
  const m = src.match(re);
  if (m) {
    const have = new Set(m[1].split(",").map((s) => s.trim()).filter(Boolean));
    icons.forEach((i) => have.add(i));
    return src.replace(re, `import { ${[...have].join(", ")} } from "lucide-react";`);
  }
  return src.replace(/("use client";\n)/, `$1import { ${icons.join(", ")} } from "lucide-react";\n`);
}
function ensureEmptyState(src) {
  if (src.includes('from "@/components/ui/empty-state"')) return src;
  const inject = `import { EmptyState } from "@/components/ui/empty-state";\n`;
  if (/from "lucide-react";\n/.test(src)) return src.replace(/(import[^\n]*from "lucide-react";\n)/, `$1${inject}`);
  return src.replace(/("use client";\n)/, `$1${inject}`);
}

let changed = 0;
for (const job of JOBS) {
  const path = `${B}/${job.file}`;
  let src = readFileSync(path, "utf8");
  if (!src.includes(job.search)) { console.error(`❌ 未命中: ${job.file} :: ${job.search.slice(0, 40)}`); process.exitCode = 1; continue; }
  src = ensureLucide(src, job.icons);
  src = ensureEmptyState(src);
  src = src.replace(job.search, job.replace);
  writeFileSync(path, src);
  changed++;
  console.log(`✅ ${job.file}  [${job.icons.join(",")}]`);
}
console.log(`\n共改 ${changed}/${JOBS.length} 处`);
