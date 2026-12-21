import type { ReactNode } from "react";

export default function TiendaLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen flex-col bg-[var(--arm-bg)] text-[var(--arm-ink)]">{children}</div>;
}
