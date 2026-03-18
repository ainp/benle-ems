/**
 * 截图管理模块
 * 并行截图 + manifest.json 累加写入（解决跨进程数据传递）
 */
import { Page } from "@playwright/test";
import fs from "fs";
import path from "path";

const SCREENSHOTS_DIR = path.join(__dirname, "..", "screenshots");
const MANIFEST_PATH = path.join(SCREENSHOTS_DIR, "manifest.json");

export interface ScreenshotEntry {
  module: string;
  step: string;
  oldPath: string;
  newPath: string;
  timestamp: string;
}

/**
 * 确保截图目录和 manifest 文件存在
 */
function ensureDir() {
  if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }
  if (!fs.existsSync(MANIFEST_PATH)) {
    fs.writeFileSync(MANIFEST_PATH, "[]");
  }
}

/**
 * 对新旧系统页面并行截图，并记录到 manifest.json
 * @param oldPage 旧系统页面
 * @param newPage 新系统页面
 * @param module 模块名（如 "dashboard", "leads"）
 * @param step 步骤名（如 "list", "create-form"）
 */
export async function takeComparisonScreenshot(
  oldPage: Page,
  newPage: Page,
  module: string,
  step: string
): Promise<{ oldPath: string; newPath: string }> {
  ensureDir();

  const timestamp = Date.now().toString();
  const oldFileName = `${module}_${step}_old_${timestamp}.png`;
  const newFileName = `${module}_${step}_new_${timestamp}.png`;
  const oldPath = path.join(SCREENSHOTS_DIR, oldFileName);
  const newPath = path.join(SCREENSHOTS_DIR, newFileName);

  // 并行截图
  await Promise.all([
    oldPage.screenshot({ path: oldPath, fullPage: true }),
    newPage.screenshot({ path: newPath, fullPage: true }),
  ]);

  // 累加写入 manifest（文件锁简化：单 worker 模式下无竞争）
  const manifest: ScreenshotEntry[] = JSON.parse(
    fs.readFileSync(MANIFEST_PATH, "utf-8")
  );
  manifest.push({
    module,
    step,
    oldPath: oldFileName,
    newPath: newFileName,
    timestamp: new Date().toISOString(),
  });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));

  return { oldPath, newPath };
}

/**
 * 清空截图目录和 manifest（测试开始前调用）
 */
export function clearScreenshots() {
  if (fs.existsSync(SCREENSHOTS_DIR)) {
    const files = fs.readdirSync(SCREENSHOTS_DIR);
    for (const file of files) {
      fs.unlinkSync(path.join(SCREENSHOTS_DIR, file));
    }
  }
  ensureDir();
}
