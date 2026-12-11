import path from "node:path";
import type { NextConfig } from "next";

// The browser only ever talks to this Next.js server. Requests to /api/* are
// forwarded to the Express API, so the session cookie stays first-party and
// the API never needs CORS.
const apiUrl = process.env.API_URL ?? "http://127.0.0.1:4000";
const isDev = process.env.NODE_ENV === "development";
// HTTPS-only headers go out only on Vercel, so a local `npm start` over plain HTTP keeps working.
const onHttps = !!process.env.VERCEL;
// Previews and local runs may frame their own pages, so /layout-check.html can render
// /states at many widths and measure them. Production never allows framing.
const framable = process.env.VERCEL_ENV !== "production";

// No nonces: they would force every page to render dynamically. Inline scripts are
// allowed because Next.js inlines its bootstrap; everything else is same-origin only.
// See node_modules/next/dist/docs/app/guides/content-security-policy.md ("Without Nonces").
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  // vercel.com/api/blob: the hosted demo sends files straight to private Blob storage (see uploadFile).
  `connect-src 'self' https://vercel.com${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  framable ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
  ...(onHttps ? ["upgrade-insecure-requests"] : []),
].join("; ");

const nextConfig: NextConfig = {
  // Uploads pass through the /api rewrite; allow the API's 25 MB limit (plus form overhead).
  experimental: { proxyClientMaxBodySize: "30mb", agentUpgrade: false },
  agentRules: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: path.resolve(import.meta.dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: framable ? "SAMEORIGIN" : "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          ...(onHttps ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
        ],
      },
    ];
  },
};

export default nextConfig;
