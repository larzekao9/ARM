import type { Viewport } from "next";
import type { ReactNode } from "react";
import { ProveedorAvisos } from "@/views/panel/avisos";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <div className="panel-arm">
      <ProveedorAvisos>{children}</ProveedorAvisos>
    </div>
  );
}
