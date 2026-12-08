import type { NextConfig } from "next";
import path from "path";

const isDev = process.env.NODE_ENV === "development";
// Vercel runs the Next server + Python /api routers. Static `output: "export"`
// is for offline/`serve out` previews only — it cannot ship App Router proxies.
const useStaticExport =
  !isDev && process.env.VERCEL !== "1" && process.env.ZGIIS_STATIC_EXPORT === "1";
const localBackendUrl = (process.env.ZGIIS_BACKEND_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

const nextConfig: NextConfig = {
  // Keep development and production output separate. `next dev` can then
  // reuse its compiled routes without racing `next build` for `.next`.
  distDir: isDev ? ".next-dev" : ".next",
  // Keep a real Next server in `next dev` (and on Vercel) so we can proxy
  // /backend and /api/zgiis → FastAPI when the preview ingress forwards one port.
  ...(useStaticExport ? { output: "export" as const } : {}),
  trailingSlash: true,
  // Keep `/backend/...` paths without forced trailing slashes so the FastAPI
  // proxy hits `/space-weather/current` (200) instead of `/.../current/` (404).
  skipTrailingSlashRedirect: true,
  images: {
    unoptimized: true,
  },
  async headers() {
    // Webpack reuses chunk URLs after edits in development. Let Next control their caching.
    if (isDev) return [];
    return [
      {
        source: "/_next/static/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
  experimental: {
    // Tree-shake heavy chart/map/3D barrels so mobile chunks stay smaller.
    optimizePackageImports: [
      "chart.js",
      "react-chartjs-2",
      "ol",
      "three",
      "@react-three/fiber",
      "@react-three/drei",
    ],
    // The 7-day TEC history query can take about a minute when the database is busy.
    proxyTimeout: 120_000,
  },
  // Next 16 blocks disallowed hosts for /_next/* in development, which can
  // prevent hydration and leave Live Metric stuck on "Connecting".
  // Allow local + Cursor/cloud preview hostnames used to open the forwarded port.
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    "*.cursor.sh",
    "*.cursorapi.com",
    "*.cursorusercontent.com",
    "*.cursor.com",
    // Cursor Cloud Agent port-forward previews (p-<port>-pod-*.agent.cvm.dev)
    "*.agent.cvm.dev",
    "**.agent.cvm.dev",
    "*.cvm.dev",
    "**.cvm.dev",
    // Exact host from current agent preview (also covered by wildcards).
    "p-3100-pod-ejgw4odx2bes3jj4x7kbv7nsoi-ec84681ac143a9c58fa4-us4.agent.cvm.dev",
    "*.ngrok-free.app",
    "*.ngrok.io",
  ],
  async rewrites() {
    if (!isDev) return [];
    return [
      {
        source: "/backend/:path*",
        destination: `${localBackendUrl}/:path*`,
      },
    ];
  },
  turbopack: {
    root: path.resolve(__dirname, ".."),
  },
  // OpenLayers modules are large; default webpack chunkLoadTimeout (120s) can
  // still fire under slow HMR / parallel chunk pressure in cloud VMs.
  // Keep all `ol` package code in one async chunk so CorsMap does not race
  // a dozen `_app-pages-browser_node_modules_ol_*` loads.
  webpack: (config, { dev }) => {
    config.output = {
      ...config.output,
      // Dev HMR can stall chunk fetches; give the browser more headroom.
      chunkLoadTimeout: dev ? 600_000 : 300_000,
    };
    const split = config.optimization?.splitChunks;
    if (split && typeof split === "object") {
      config.optimization = {
        ...config.optimization,
        splitChunks: {
          ...split,
          cacheGroups: {
            ...(typeof split.cacheGroups === "object" ? split.cacheGroups : {}),
            openlayers: {
              test: /[\\/]node_modules[\\/]ol[\\/]/,
              name: "openlayers",
              chunks: "all",
              priority: 40,
              enforce: true,
              reuseExistingChunk: true,
            },
            chartjs: {
              test: /[\\/]node_modules[\\/](chart\.js|react-chartjs-2)[\\/]/,
              name: "chartjs",
              chunks: "all",
              priority: 35,
              enforce: true,
              reuseExistingChunk: true,
            },
            three: {
              test: /[\\/]node_modules[\\/](three|@react-three[\\/]fiber|@react-three[\\/]drei)[\\/]/,
              name: "three",
              chunks: "async",
              priority: 38,
              enforce: true,
              reuseExistingChunk: true,
            },
          },
        },
      };
    }
    return config;
  },
};

export default nextConfig;
