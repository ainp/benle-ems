import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import "./globals.css";
// Noto Sans SC（中文）：@fontsource unicode-range 分片，按首屏实际用字按需加载、
// 全字符集零漏字（动态人名/课程名生僻字也覆盖）；自托管 woff2 不依赖 Google Fonts CDN
import "@fontsource/noto-sans-sc/400.css";
import "@fontsource/noto-sans-sc/500.css";
import "@fontsource/noto-sans-sc/600.css";
import "@fontsource/noto-sans-sc/700.css";

// Nunito（拉丁/数字）：next/font/local 自托管 + 自动 preload + size-adjust 兜底零 CLS。
// 置于 font 链最前接管 ASCII 与 tabular-nums，中文自动 fallback 到 Noto Sans SC。
const nunito = localFont({
  variable: "--font-nunito",
  display: "swap",
  src: [
    { path: "./fonts/nunito-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/nunito-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/nunito-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/nunito-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
});

// JetBrains Mono（数字/编号场景）：next/font/local 自托管子集（scripts/build-numeric-font.mjs 产出）。
// 引入原因——Nunito 源头无 tnum/zero，无法做等宽对齐与斜杠零；JBMono 等宽天然列对齐 +
// `zero` 特性跨平台保证斜杠零（区分 0/O）。经 --font-mono token 接管全站 font-mono 与 .tabular 工具类。
const jetbrainsMono = localFont({
  variable: "--font-jetbrains-mono",
  display: "swap",
  src: [
    { path: "./fonts/jetbrains-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/jetbrains-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/jetbrains-mono-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/jetbrains-mono-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
});

export const metadata: Metadata = {
  title: {
    default: "EMS - 教务管理系统",
    template: "%s | EMS",
  },
  description: "多校区教务管理系统 - 本乐戏剧教育",
  robots: { index: false, follow: false }, // 后台系统不需要被搜索引擎索引
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" className={`${nunito.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen antialiased">
        {children}
        <Toaster
          richColors
          position="top-center"
          closeButton
          expand
          toastOptions={{
            style: {
              fontSize: "15px",
              padding: "14px 18px",
              minWidth: "320px",
            },
          }}
        />
      </body>
    </html>
  );
}
