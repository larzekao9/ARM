import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@mastra/*", "exceljs"],
  // Para mostrar la demo por un túnel de Cloudflare en desarrollo (si no, Next bloquea /_next/hmr y la página sale en negro).
  allowedDevOrigins: ["*.trycloudflare.com"],
  // Los catálogos (Excel/PDF) pesan más que el límite por defecto de 1 MB.
  experimental: { serverActions: { bodySizeLimit: "9mb" } },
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
