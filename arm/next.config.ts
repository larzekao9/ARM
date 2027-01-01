import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Sin el botón redondo de Next en desarrollo: tapaba «Cerrar sesión».
  devIndicators: false,
  serverExternalPackages: ["exceljs"],
  // Para mostrar la demo por un túnel de Cloudflare en desarrollo (si no, Next bloquea /_next/hmr y la página sale en negro).
  allowedDevOrigins: ["*.trycloudflare.com"],
  // Los catálogos (Excel/PDF) pesan más que el límite por defecto de 1 MB.
  experimental: { serverActions: { bodySizeLimit: "9mb" } },
  // Cabeceras de seguridad en todas las respuestas: sin incrustar el panel en otras webs ni adivinar tipos de archivo.
  async headers() {
    return [
      {
        source: "/acceso/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
    ];
  },
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // Raíz del repositorio: las dos apps comparten packages/ y node_modules.
    root: path.resolve(__dirname, ".."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
