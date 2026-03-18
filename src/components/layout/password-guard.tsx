"use client";

import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** 检测 mustChangePassword 标记，强制跳转改密页面 */
export function PasswordGuard({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "authenticated" && session?.user?.mustChangePassword) {
      router.replace("/change-password");
    }
  }, [status, session, router]);

  if (status === "loading") return null;
  if (session?.user?.mustChangePassword) return null;

  return <>{children}</>;
}
