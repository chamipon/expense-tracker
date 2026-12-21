import type { NextConfig } from "next";
import path from "path";
const local =
  process.env.NODE_ENV === "development" &&
  !process.env.VERCEL &&
  process.env.HEARTH_LOCAL === "1";
const config: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  turbopack: { root: path.join(__dirname, "..") },
  outputFileTracingRoot: path.join(__dirname, ".."),
  async rewrites() {
    return {
      beforeFiles: local
        ? [
            {
              source: "/api/:path*",
              destination: "http://127.0.0.1:3001/:path*",
            },
          ]
        : [],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};
export default config;
