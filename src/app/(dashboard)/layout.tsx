import { SessionProvider } from "next-auth/react";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { PasswordGuard } from "@/components/layout/password-guard";
import { TabBar } from "@/components/layout/tab-bar";
import { TabKeepAlive } from "@/components/layout/tab-keep-alive";
import { RoleNamesProvider } from "@/components/layout/role-names-provider";
import { CommandPaletteProvider } from "@/components/layout/command-palette";

/** Dashboard 布局：侧边栏 + 顶栏 + Tab栏 + KeepAlive内容区 */
export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SessionProvider>
      <PasswordGuard>
        <RoleNamesProvider>
          <div className="flex h-screen overflow-hidden">
            <Sidebar />
            <div className="flex flex-1 flex-col overflow-hidden">
              <Header />
              <TabBar />
              <main className="flex-1 min-h-0 overflow-hidden">
                <TabKeepAlive>{children}</TabKeepAlive>
              </main>
            </div>
          </div>
          <CommandPaletteProvider />
        </RoleNamesProvider>
      </PasswordGuard>
    </SessionProvider>
  );
}
