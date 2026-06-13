import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import "./globals.css";

// 西文/数字：Nunito（self-host variable woff2，对齐品牌 Gotham Rounded 圆体调性）。
// 中文走系统栈（见 globals.css：思源黑体 → PingFang SC → 微软雅黑）。
const fontSans = localFont({
  src: [
    { path: "./fonts/nunito-variable.woff2", weight: "400 800", style: "normal" },
    { path: "./fonts/nunito-italic-variable.woff2", weight: "400 800", style: "italic" },
  ],
  variable: "--font-sans-en",
  display: "swap",
});

// 防暗色模式首屏闪烁（FOUC）：SSR 注入，在 body 渲染前读 localStorage 设置 .dark。
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('theme')||'system';var m=window.matchMedia('(prefers-color-scheme:dark)').matches;if(t==='dark'||(t==='system'&&m))document.documentElement.classList.add('dark');}catch(e){}})();`;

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
    <html lang="zh-CN" className={fontSans.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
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
