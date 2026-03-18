/**
 * HTML 对比报告生成器
 * 读取 manifest.json → 将截图 base64 内嵌 → 生成独立可查看的 HTML 报告
 */
import fs from "fs";
import path from "path";
import type { ScreenshotEntry } from "./screenshot";

const SCREENSHOTS_DIR = path.join(__dirname, "..", "screenshots");
const REPORTS_DIR = path.join(__dirname, "..", "reports");

/**
 * 将图片文件转换为 base64 data URI
 */
function imageToBase64(filePath: string): string {
  const buffer = fs.readFileSync(filePath);
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

/**
 * 按模块分组截图条目
 */
function groupByModule(entries: ScreenshotEntry[]): Record<string, ScreenshotEntry[]> {
  const groups: Record<string, ScreenshotEntry[]> = {};
  for (const entry of entries) {
    if (!groups[entry.module]) {
      groups[entry.module] = [];
    }
    groups[entry.module].push(entry);
  }
  return groups;
}

/**
 * 生成 HTML 对比报告
 */
export function generateComparisonReport(): string {
  const manifestPath = path.join(SCREENSHOTS_DIR, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.warn("manifest.json 不存在，跳过报告生成");
    return "";
  }

  const entries: ScreenshotEntry[] = JSON.parse(
    fs.readFileSync(manifestPath, "utf-8")
  );

  if (entries.length === 0) {
    console.warn("manifest.json 为空，跳过报告生成");
    return "";
  }

  const groups = groupByModule(entries);

  // 生成每个对比项的 HTML
  const comparisonsHtml = Object.entries(groups)
    .map(([module, items]) => {
      const itemsHtml = items
        .map((item) => {
          const oldImgPath = path.join(SCREENSHOTS_DIR, item.oldPath);
          const newImgPath = path.join(SCREENSHOTS_DIR, item.newPath);

          const oldSrc = fs.existsSync(oldImgPath)
            ? imageToBase64(oldImgPath)
            : "";
          const newSrc = fs.existsSync(newImgPath)
            ? imageToBase64(newImgPath)
            : "";

          return `
        <div class="comparison-pair">
          <h3>${item.step}</h3>
          <p class="timestamp">截图时间: ${item.timestamp}</p>
          <div class="side-by-side">
            <div class="screenshot old">
              <div class="label old-label">旧系统 (Legacy)</div>
              ${oldSrc ? `<img src="${oldSrc}" alt="旧系统 - ${item.step}" />` : '<p class="missing">截图缺失</p>'}
            </div>
            <div class="screenshot new">
              <div class="label new-label">新系统 (New)</div>
              ${newSrc ? `<img src="${newSrc}" alt="新系统 - ${item.step}" />` : '<p class="missing">截图缺失</p>'}
            </div>
          </div>
        </div>`;
        })
        .join("\n");

      return `
      <section class="module">
        <h2>${module}</h2>
        ${itemsHtml}
      </section>`;
    })
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>A/B 对比验证报告</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f5f5f5; color: #333; padding: 24px; }
    h1 { text-align: center; margin-bottom: 8px; font-size: 28px; }
    .subtitle { text-align: center; color: #666; margin-bottom: 32px; }
    .module { background: #fff; border-radius: 12px; padding: 24px; margin-bottom: 24px; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
    .module h2 { font-size: 22px; margin-bottom: 16px; padding-bottom: 8px; border-bottom: 2px solid #eee; }
    .comparison-pair { margin-bottom: 32px; }
    .comparison-pair h3 { font-size: 16px; color: #555; margin-bottom: 4px; }
    .timestamp { font-size: 12px; color: #999; margin-bottom: 12px; }
    .side-by-side { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    .screenshot { border-radius: 8px; overflow: hidden; border: 2px solid #eee; }
    .screenshot.old { border-color: #fecaca; }
    .screenshot.new { border-color: #bbf7d0; }
    .screenshot img { width: 100%; display: block; }
    .label { padding: 8px 12px; font-weight: 600; font-size: 14px; }
    .old-label { background: #fef2f2; color: #dc2626; }
    .new-label { background: #f0fdf4; color: #16a34a; }
    .missing { padding: 40px; text-align: center; color: #999; }
    .summary { text-align: center; padding: 16px; color: #666; }
  </style>
</head>
<body>
  <h1>A/B 双轨对比验证报告</h1>
  <p class="subtitle">旧系统 vs 新系统 — 功能还原度对比 | 生成时间: ${new Date().toLocaleString("zh-CN")}</p>
  ${comparisonsHtml}
  <p class="summary">共 ${entries.length} 组对比截图，覆盖 ${Object.keys(groups).length} 个模块</p>
</body>
</html>`;

  // 写入报告文件
  if (!fs.existsSync(REPORTS_DIR)) {
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
  }
  const reportPath = path.join(REPORTS_DIR, "ab-comparison.html");
  fs.writeFileSync(reportPath, html);
  console.log(`对比报告已生成: ${reportPath}`);

  return reportPath;
}
