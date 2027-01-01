"use client";

import Link from "next/link";
import { useEffect } from "react";

function extraerDigest(err: unknown): string | null {
  if (err && typeof err === "object" && "digest" in err) {
    const d = (err as { digest?: unknown }).digest;
    if (typeof d === "string" && d.trim()) return d.trim();
  }
  return null;
}

export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest = extraerDigest(error);

  useEffect(() => {
    console.error("[global-error]", digest ?? "sin-codigo");
  }, [digest]);

  return (
    <html lang="es">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px 16px",
          background: "#f4f6f3",
          color: "#13201c",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
        }}
      >
        <main
          style={{
            width: "100%",
            maxWidth: "420px",
            background: "#ffffff",
            border: "1px solid #dbe2de",
            borderRadius: "16px",
            padding: "24px",
            textAlign: "center",
          }}
        >
          <p style={{ margin: 0, fontSize: "14px", fontWeight: 600, color: "#b3261e" }}>
            Error inesperado
          </p>
          <h1 style={{ margin: "8px 0 0", fontSize: "22px", fontWeight: 700 }}>
            No se pudo mostrar la aplicación
          </h1>
          <p style={{ margin: "10px 0 0", fontSize: "14px", color: "#51605a", lineHeight: 1.5 }}>
            Sus datos siguen seguros. Intente cargar nuevamente o vuelva a Hoy.
          </p>
          {digest && (
            <p
              style={{
                margin: "14px 0 0",
                padding: "8px 12px",
                borderRadius: "8px",
                background: "#f4f6f3",
                fontFamily: "monospace",
                fontSize: "12px",
                color: "#51605a",
              }}
            >
              Código de ayuda: {digest}
            </p>
          )}
          <div style={{ marginTop: "20px", display: "flex", gap: "8px", justifyContent: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => retry()}
              style={{
                minHeight: "44px",
                padding: "0 20px",
                borderRadius: "10px",
                border: "none",
                background: "#0b6b54",
                color: "#ffffff",
                fontSize: "14px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Volver a intentar
            </button>
            <Link
              href="/panel"
              style={{
                minHeight: "44px",
                padding: "0 20px",
                borderRadius: "10px",
                border: "1px solid #7a8a83",
                background: "#ffffff",
                color: "#13201c",
                fontSize: "14px",
                fontWeight: 600,
                textDecoration: "none",
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              Ir a Hoy
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
