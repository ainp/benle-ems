import { SessionProvider } from "next-auth/react";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { PasswordGuard } from "@/components/layout/password-guard";

/** Dashboard 布局：侧边栏 + 顶栏 + 内容区 */
export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SessionProvider>
      <PasswordGuard>
        <div className="flex h-screen overflow-hidden">
          <Sidebar />
          <div className="flex flex-1 flex-col overflow-hidden">
            <Header />
            <main className="flex-1 min-h-0 overflow-y-auto p-6">{children}</main>
          </div>
        </div>
      </PasswordGuard>
    </SessionProvider>
  );
}
