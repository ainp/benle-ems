#!/usr/bin/env node
/**
 * 档2 Batch1 — settings 空态 codemod（显式逐文件精确全行替换，遵 lessons #295）。
 * 每条 search 都是完整全行字面量；icon 语义化；带 action 文案拆 title/description。
 * 幂等：已含 EmptyState 的行跳过。
 */
import { readFileSync, writeFileSync } from "node:fs";

const B = "src/app/(dashboard)/settings";
const ER = (n, icon, body) =>
  `<TableRow><TableCell colSpan={${n}} className="p-0"><EmptyState size="sm" icon={${icon}} ${body} /></TableCell></TableRow>`;

/** @type {{file:string, icons:string[], search:string, replace:string}[]} */
const JOBS = [
  {
    file: "courses-category-section.tsx", icons: ["FolderTree"],
    search: `<TableRow><TableCell colSpan={4} className="text-center py-6 text-muted-foreground">暂无分类</TableCell></TableRow>`,
    replace: ER(4, "FolderTree", `title="暂无分类"`),
  },
  {
    file: "courses-level-section.tsx", icons: ["Layers"],
    search: `<TableRow><TableCell colSpan={5} className="text-center py-6 text-muted-foreground">暂无级别</TableCell></TableRow>`,
    replace: ER(5, "Layers", `title="暂无级别"`),
  },
  {
    file: "courses-list-section.tsx", icons: ["BookOpen"],
    search: `<TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">暂无课程</TableCell></TableRow>`,
    replace: ER(6, "BookOpen", `title="暂无课程"`),
  },
  {
    file: "transfers-tab.tsx", icons: ["ArrowLeftRight"],
    search: `<TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">暂无记录</TableCell></TableRow>`,
    replace: ER(7, "ArrowLeftRight", `title="暂无记录"`),
  },
  {
    file: "dicts-tab.tsx", icons: ["List"],
    search: `<TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">暂无数据</TableCell></TableRow>`,
    replace: ER(5, "List", `title="暂无数据"`),
  },
  {
    file: "school-dict-section.tsx", icons: ["School"],
    search: `<TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">暂无数据</TableCell></TableRow>`,
    replace: ER(6, "School", `title="暂无数据"`),
  },
  {
    file: "roles-tab.tsx", icons: ["ShieldCheck"],
    search: `<TableRow><TableCell colSpan={4} className="text-center py-8 text-muted-foreground">暂无角色</TableCell></TableRow>`,
    replace: ER(4, "ShieldCheck", `title="暂无角色"`),
  },
  {
    file: "discount-policies-tab.tsx", icons: ["BadgePercent"],
    search: `<TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">暂无{businessTypeLabels[activeTab]}政策</TableCell></TableRow>`,
    replace: ER(9, "BadgePercent", "title={`暂无${businessTypeLabels[activeTab]}政策`}"),
  },
  {
    file: "users-tab.tsx", icons: ["Users", "SearchX"],
    search: `<TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">{hasActiveFilter ? "没有符合条件的用户" : "暂无用户"}</TableCell></TableRow>`,
    replace: `<TableRow><TableCell colSpan={8} className="p-0"><EmptyState size="sm" icon={hasActiveFilter ? SearchX : Users} title={hasActiveFilter ? "没有符合条件的用户" : "暂无用户"} description={hasActiveFilter ? "试试调整筛选条件" : undefined} /></TableCell></TableRow>`,
  },
  {
    file: "schools-tab.tsx", icons: ["School"],
    search: `<TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">暂无已启用学校，点击「添加学校」从字典中启用</TableCell></TableRow>`,
    replace: ER(5, "School", `title="暂无已启用学校" description="点击「添加学校」从字典中启用"`),
  },
  {
    file: "qr-codes-tab.tsx", icons: ["QrCode"],
    search: `<p className="text-center text-muted-foreground py-16">暂无应急码，请点击「新增应急码」添加</p>`,
    replace: `<EmptyState size="sm" icon={QrCode} title="暂无应急码" description="点击右上角「新增应急码」添加" />`,
  },
  {
    file: "merchant-accounts-tab.tsx", icons: ["Wallet"],
    search: `<p className="text-center text-muted-foreground py-16">暂无收款账户，请点击「新增收款账户」添加</p>`,
    replace: `<EmptyState size="sm" icon={Wallet} title="暂无收款账户" description="点击右上角「新增收款账户」添加" />`,
  },
  {
    file: "holidays-data-tab.tsx", icons: ["CalendarDays"],
    search: `<p className="text-center py-8 text-muted-foreground">暂无假期数据，点击「快速导入」导入年度法定假日</p>`,
    replace: `<EmptyState size="sm" icon={CalendarDays} title="暂无假期数据" description="点击「快速导入」导入年度法定假日" />`,
  },
  {
    file: "holiday-preset-sources-tab.tsx", icons: ["Database"],
    search: `<p className="text-center py-8 text-muted-foreground">暂无预设数据，请先拉取年份</p>`,
    replace: `<EmptyState size="sm" icon={Database} title="暂无预设数据" description="请先拉取年份" />`,
  },
  {
    file: "courses-sku-dialog.tsx", icons: ["Tags"],
    search: `<p className="text-center text-sm text-muted-foreground py-8">暂无规格，点击「新增规格」开始配置</p>`,
    replace: `<EmptyState size="sm" icon={Tags} title="暂无规格" description="点击「新增规格」开始配置" />`,
  },
  {
    file: "proxy-settings-tab.tsx", icons: ["SlidersHorizontal"],
    search: `<p className="text-center text-muted-foreground py-8">暂无可配置项</p>`,
    replace: `<EmptyState size="sm" icon={SlidersHorizontal} title="暂无可配置项" />`,
  },
];

function ensureLucide(src, icons) {
  const re = /import\s*\{([^}]*)\}\s*from\s*["']lucide-react["'];/;
  const m = src.match(re);
  if (m) {
    const have = new Set(m[1].split(",").map((s) => s.trim()).filter(Boolean));
    icons.forEach((i) => have.add(i));
    const merged = [...have].join(", ");
    return src.replace(re, `import { ${merged} } from "lucide-react";`);
  }
  // 无 lucide import：插到 "use client"; 之后
  const inject = `import { ${icons.join(", ")} } from "lucide-react";\n`;
  return src.replace(/("use client";\n)/, `$1${inject}`);
}

function ensureEmptyState(src) {
  if (src.includes('from "@/components/ui/empty-state"')) return src;
  const inject = `import { EmptyState } from "@/components/ui/empty-state";\n`;
  // 插到第一处 lucide-react import 行之后；若仍无则插到 "use client"; 后
  if (/from "lucide-react";\n/.test(src)) {
    return src.replace(/(import[^\n]*from "lucide-react";\n)/, `$1${inject}`);
  }
  return src.replace(/("use client";\n)/, `$1${inject}`);
}

let changed = 0;
for (const job of JOBS) {
  const path = `${B}/${job.file}`;
  let src = readFileSync(path, "utf8");
  if (!src.includes(job.search)) {
    console.error(`❌ 未命中 search: ${job.file}`);
    process.exitCode = 1;
    continue;
  }
  src = ensureLucide(src, job.icons);
  src = ensureEmptyState(src);
  src = src.replace(job.search, job.replace);
  writeFileSync(path, src);
  changed++;
  console.log(`✅ ${job.file}  [${job.icons.join(",")}]`);
}
console.log(`\n共改 ${changed}/${JOBS.length} 文件`);
