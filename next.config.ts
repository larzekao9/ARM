import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  serverExternalPackages: ["@mastra/*", "exceljs"],
  // Para mostrar la demo por un túnel de Cloudflare en desarrollo (si no, Next bloquea /_next/hmr y la página sale en negro).
  allowedDevOrigins: ["*.trycloudflare.com"],
  // Los catálogos (Excel/PDF) pesan más que el límite por defecto de 1 MB.
  experimental: { serverActions: { bodySizeLimit: "9mb" } },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
