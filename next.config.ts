import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite (local/dev/test database) ships WASM + data files; keep it out of the bundle.
  serverExternalPackages: ["@electric-sql/pglite", "web-push"],
  // content/ is read at runtime by server code; make sure Vercel ships it.
  outputFileTracingIncludes: { "/**": ["./content/**/*", "./drizzle/**/*"] },
  images: { formats: ["image/avif", "image/webp"] },
};

export default nextConfig;
