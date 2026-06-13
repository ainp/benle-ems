import type { Metadata, Viewport } from "next";
import { Toaster } from "sonner";
import "./globals.css";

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
    <html lang="zh-CN">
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
