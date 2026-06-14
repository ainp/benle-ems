#!/usr/bin/env node
/**
 * 档2 Batch4 — finance + admin/franchise 空态 codemod（精确全行/全块匹配）。
 * 跳过 member-user-select（max-h-56 紧凑 typeahead，字段级）。
 */
import { readFileSync, writeFileSync } from "node:fs";

const R = "src/app/(dashboard)";
const JOBS = [
  // ---- finance ----
  { file: "finance/supervise-tab.tsx", icons: ["Landmark"],
    search: `<p className="text-center text-muted-foreground py-8">暂无监管支付记录</p>`,
    replace: `<EmptyState size="sm" icon={Landmark} title="暂无监管支付记录" />` },
  { file: "finance/finance-supervise-tab.tsx", icons: ["Landmark"],
    search: `<p className="text-center text-muted-foreground py-8">暂无监管支付记录</p>`,
    replace: `<EmptyState size="sm" icon={Landmark} title="暂无监管支付记录" />` },
  { file: "finance/finance-refund-tab.tsx", icons: ["RotateCcw"],
    search: `        <div className="text-center py-16">
          <RotateCcw className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <p className="mt-4 text-muted-foreground">暂无退款申请</p>
        </div>`,
    replace: `        <EmptyState icon={RotateCcw} title="暂无退款申请" />` },
  { file: "finance/page.tsx", icons: ["CreditCard"],
    search: `            <div className="text-center py-16">
              <CreditCard className="mx-auto h-12 w-12 text-muted-foreground/50" />
              <p className="mt-4 text-muted-foreground">暂无支付记录</p>
            </div>`,
    replace: `            <EmptyState icon={CreditCard} title="暂无支付记录" />` },
  { file: "finance/payment-tab.tsx", icons: ["CreditCard"],
    search: `      <div className="text-center py-16">
        <CreditCard className="mx-auto h-12 w-12 text-muted-foreground/50" />
        <p className="mt-4 text-muted-foreground">暂无支付记录</p>
      </div>`,
    replace: `      <EmptyState icon={CreditCard} title="暂无支付记录" />` },
  // ---- admin/franchise ----
  { file: "admin/franchise/organizations/page.tsx", icons: ["Building2"],
    search: `                <TableRow>
                  <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                    暂无加盟商，点击右上角「新增加盟商」开始
                  </TableCell>
                </TableRow>`,
    replace: `                <TableRow>
                  <TableCell colSpan={9} className="p-0">
                    <EmptyState size="sm" icon={Building2} title="暂无加盟商" description="点击右上角「新增加盟商」开始" />
                  </TableCell>
                </TableRow>` },
  { file: "admin/franchise/organizations/[id]/agreements-tab.tsx", icons: ["FileText"],
    search: `                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    暂无加盟协议，点击右上角「新增合同」开始
                  </TableCell>
                </TableRow>`,
    replace: `                <TableRow>
                  <TableCell colSpan={8} className="p-0">
                    <EmptyState size="sm" icon={FileText} title="暂无加盟协议" description="点击右上角「新增合同」开始" />
                  </TableCell>
                </TableRow>` },
  { file: "admin/franchise/organizations/[id]/members-tab.tsx", icons: ["UserPlus"],
    search: `                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    暂无成员，点击右上角「新增成员」开始授权
                  </TableCell>
                </TableRow>`,
    replace: `                <TableRow>
                  <TableCell colSpan={5} className="p-0">
                    <EmptyState size="sm" icon={UserPlus} title="暂无成员" description="点击右上角「新增成员」开始授权" />
                  </TableCell>
                </TableRow>` },
  { file: "admin/franchise/organizations/[id]/data-export-tab.tsx", icons: ["Download"],
    search: `                <TableRow>
                  <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                    暂无导出任务
                  </TableCell>
                </TableRow>`,
    replace: `                <TableRow>
                  <TableCell colSpan={10} className="p-0">
                    <EmptyState size="sm" icon={Download} title="暂无导出任务" />
                  </TableCell>
                </TableRow>` },
  { file: "admin/franchise/settlements/dashboard-tab.tsx", icons: ["TrendingUp"],
    search: `<p className="py-12 text-center text-sm text-muted-foreground">暂无数据</p>`,
    replace: `<EmptyState size="sm" icon={TrendingUp} title="暂无数据" />` },
  { file: "admin/franchise/settlements/page.tsx", icons: ["Receipt"],
    search: `<TableRow><TableCell colSpan={isHq ? 8 : 7} className="text-center py-8 text-muted-foreground">暂无月结记录</TableCell></TableRow>`,
    replace: `<TableRow><TableCell colSpan={isHq ? 8 : 7} className="p-0"><EmptyState size="sm" icon={Receipt} title="暂无月结记录" /></TableCell></TableRow>` },
  { file: "admin/franchise/organizations/[id]/campuses-tab.tsx", icons: ["Building2"],
    search: `                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    {isHQ
                      ? "HQ 名下暂无校区"
                      : "该加盟商名下暂无校区，点击「+ 划入 HQ 校区」开始"}
                  </TableCell>
                </TableRow>`,
    replace: `                <TableRow>
                  <TableCell colSpan={6} className="p-0">
                    <EmptyState
                      size="sm"
                      icon={Building2}
                      title={isHQ ? "HQ 名下暂无校区" : "该加盟商名下暂无校区"}
                      description={isHQ ? undefined : "点击「+ 划入 HQ 校区」开始"}
                    />
                  </TableCell>
                </TableRow>` },
  { file: "admin/franchise/organizations/[id]/campuses-tab.tsx", icons: ["Building2"],
    search: `<p className="text-sm text-muted-foreground py-4">HQ 名下暂无可划出校区</p>`,
    replace: `<EmptyState size="sm" icon={Building2} title="HQ 名下暂无可划出校区" />` },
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
  const path = `${R}/${job.file}`;
  let src = readFileSync(path, "utf8");
  if (!src.includes(job.search)) { console.error(`❌ 未命中: ${job.file}`); process.exitCode = 1; continue; }
  src = ensureLucide(src, job.icons);
  src = ensureEmptyState(src);
  src = src.replace(job.search, job.replace);
  writeFileSync(path, src);
  changed++;
  console.log(`✅ ${job.file}  [${job.icons.join(",")}]`);
}
console.log(`\n共改 ${changed}/${JOBS.length} 处`);
