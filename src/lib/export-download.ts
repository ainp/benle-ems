"use client";

/**
 * 浏览器端下载 helper（配合 ExportMenu 的 onExport 回调）。
 * 触发 fetch + Blob + 隐藏 <a> 点击的标准下载链路。
 */

import { toast } from "sonner";

/**
 * 从 URL 下载文件到本地。
 * - 自动从 Content-Disposition 解析 filename（兼容 filename* / filename 双格式）
 * - 失败抛 toast，调用方不需要再 try/catch
 */
export async function downloadFromUrl(url: string, fallbackFilename = "report"): Promise<void> {
  try {
    const r = await fetch(url, { credentials: "include" });
    if (!r.ok) {
      const text = await r.text().catch(() => "");
      toast.error(`导出失败（HTTP ${r.status}）${text.slice(0, 200)}`);
      return;
    }
    const disposition = r.headers.get("Content-Disposition") ?? "";
    const matchStar = disposition.match(/filename\*=UTF-8''([^;]+)/);
    const matchPlain = disposition.match(/filename="?([^";]+)"?/);
    let filename = fallbackFilename;
    if (matchStar) filename = decodeURIComponent(matchStar[1]);
    else if (matchPlain) filename = decodeURIComponent(matchPlain[1]);

    const blob = await r.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
    toast.success(`已下载 ${filename}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "未知错误";
    toast.error(`导出异常：${msg}`);
  }
}
