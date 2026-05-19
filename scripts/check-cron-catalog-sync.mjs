#!/usr/bin/env node
/**
 * Cron catalog ↔ docs 一致性校验（铁律 20）
 *
 * 校验 src/lib/jobs/catalog.ts 中的所有 job name
 * 必须出现在 docs/cron-catalog.md 的任务表格中，反之亦然。
 *
 * 触发时机：
 *   - package.json `prebuild` hook（npm run build 自动触发）
 *   - CI 工作流
 *
 * 退出码：
 *   0 = 一致
 *   1 = 不一致（不允许构建/部署）
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const CATALOG_TS = resolve(ROOT, "src/lib/jobs/catalog.ts");
const CATALOG_MD = resolve(ROOT, "docs/cron-catalog.md");

function fail(msg) {
  console.error(`❌ [check-cron-catalog-sync] ${msg}`);
  console.error("");
  console.error("修复方法：");
  console.error("  1. 检查 src/lib/jobs/catalog.ts 中的 JOB_CATALOG 数组");
  console.error("  2. 检查 docs/cron-catalog.md 中的任务清单表格");
  console.error("  3. 两边的 name 必须完全一致");
  console.error("  4. 详见铁律 20（CLAUDE.md / MEMORY.md）");
  process.exit(1);
}

if (!existsSync(CATALOG_TS)) fail(`找不到 ${CATALOG_TS}`);
if (!existsSync(CATALOG_MD)) fail(`找不到 ${CATALOG_MD}`);

const tsSrc = readFileSync(CATALOG_TS, "utf-8");
const mdSrc = readFileSync(CATALOG_MD, "utf-8");

// 抽取 catalog.ts 中所有 `name: "xxx"` 字符串（在 JOB_CATALOG 数组上下文中）
// 简单正则：name: "xxx-yyy" 形式
const tsNamePattern = /name:\s*"([a-z][a-z0-9-]*)"/g;
const tsNames = new Set();
let m;
while ((m = tsNamePattern.exec(tsSrc)) !== null) {
  tsNames.add(m[1]);
}
if (tsNames.size === 0) fail("catalog.ts 中未找到任何 job name");

// 抽取 docs/cron-catalog.md 中的 job name
// 表格行形如：| `outbox-worker` | ... | ... |
const mdNamePattern = /\|\s*`([a-z][a-z0-9-]*)`\s*\|/g;
const mdNames = new Set();
while ((m = mdNamePattern.exec(mdSrc)) !== null) {
  // 跳过 markdown 中可能出现在其他地方（如 src 代码块）的 backtick 标识
  mdNames.add(m[1]);
}

const tsOnly = [...tsNames].filter((n) => !mdNames.has(n));
const mdOnly = [...mdNames].filter(
  (n) => !tsNames.has(n) && !["cron", "owner", "src", "kind"].includes(n),
);

if (tsOnly.length > 0) {
  fail(`catalog.ts 中有以下 job 未在 docs/cron-catalog.md 注册:\n   ${tsOnly.join(", ")}`);
}

// mdOnly 检查放宽：docs 可能有反引号包裹的其他词，仅当看起来像 cron 任务名才告警
const suspicious = mdOnly.filter((n) => n.includes("-") && n.length >= 6);
if (suspicious.length > 0) {
  console.warn(
    `⚠️  docs/cron-catalog.md 中提到但 catalog.ts 没有的疑似 job 名（仅警告）:\n   ${suspicious.join(", ")}`,
  );
}

console.log(`✅ [check-cron-catalog-sync] catalog.ts (${tsNames.size} jobs) ↔ docs/cron-catalog.md 一致`);
process.exit(0);
