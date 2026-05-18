/**
 * PDF 渲染服务（W1 skeleton；W6 周报模板落地时填渲染细节）。
 *
 * 设计：
 * - 不在 app 容器里装 Chromium，**通过 WS 远程连接 chromium-claude 容器**
 *   (browserless/chromium 镜像)，保持 app 镜像精简。
 * - puppeteer-core：只引浏览器协议层，不下载二进制（依赖外置浏览器）。
 * - 每次 renderPdf 用独立 `browser.connect` → `newPage` → `pdf` → `disconnect`，
 *   避免长连接泄漏；browserless 内部已经做并发控制（默认 3 个 session）。
 *
 * 环境变量（在 docker-compose.{dev,prod}.yml 注入）：
 *   CHROMIUM_WS_ENDPOINT  ws://chromium-claude:3000  (容器内网)
 *   CHROMIUM_TOKEN        browserless 鉴权 token（必填，否则连接被拒）
 */

import puppeteer from "puppeteer-core";

const DEFAULT_TIMEOUT_MS = 30_000;

export interface RenderPdfOptions {
  format?: "A4" | "A3" | "Letter";
  landscape?: boolean;
  margin?: { top?: string; right?: string; bottom?: string; left?: string };
  /** setContent 等待时机；默认 "load"。W6 周报模板若需等待 fetch 数据再渲染，可在调用方手动 page.waitForNetworkIdle */
  waitUntil?: "load" | "domcontentloaded";
  timeoutMs?: number;
}

function resolveEndpoint(): string {
  const base = process.env.CHROMIUM_WS_ENDPOINT;
  if (!base) throw new Error("CHROMIUM_WS_ENDPOINT 未配置——请检查 docker-compose 是否注入");
  const token = process.env.CHROMIUM_TOKEN;
  if (!token) throw new Error("CHROMIUM_TOKEN 未配置——browserless 必须鉴权");
  // browserless 用 ?token=xxx query 鉴权
  return base.includes("?") ? `${base}&token=${token}` : `${base}?token=${token}`;
}

/**
 * 渲染任意 HTML 字符串为 PDF。
 * 输入 HTML 应是完整文档（含 <html>/<head>/<body>），由调用方负责。
 */
export async function renderPdf(html: string, opts: RenderPdfOptions = {}): Promise<Buffer> {
  const browser = await puppeteer.connect({
    browserWSEndpoint: resolveEndpoint(),
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, {
      waitUntil: opts.waitUntil ?? "load",
      timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    const pdf = await page.pdf({
      format: opts.format ?? "A4",
      landscape: opts.landscape ?? false,
      printBackground: true,
      margin: {
        top: opts.margin?.top ?? "20mm",
        right: opts.margin?.right ?? "16mm",
        bottom: opts.margin?.bottom ?? "20mm",
        left: opts.margin?.left ?? "16mm",
      },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.disconnect();
  }
}

/** W1 烟测用：仅供 super_admin 调用的"hello world" PDF 生成，W6 会被周报模板取代 */
export async function renderHelloPdf(): Promise<Buffer> {
  const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>EMS PDF Skeleton</title>
    <style>
      body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; padding: 40px; }
      h1 { color: #1d4ed8; border-bottom: 2px solid #1d4ed8; padding-bottom: 8px; }
      p { color: #475569; }
    </style>
  </head>
  <body>
    <h1>EMS PDF 渲染基础设施已就绪</h1>
    <p>生成时间：${new Date().toISOString()}</p>
    <p>容器：chromium-claude (browserless/chromium)</p>
    <p>下一步：在 W6 接入周报模板。</p>
  </body>
</html>`;
  return renderPdf(html);
}
