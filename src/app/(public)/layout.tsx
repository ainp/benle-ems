/** 公开页面布局 — 无侧边栏，移动端优先 */
export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-[100dvh] bg-muted">
      {children}
    </div>
  );
}
