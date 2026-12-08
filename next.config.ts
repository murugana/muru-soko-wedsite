import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite (local/dev/test database) ships WASM + data files; keep it out of the bundle.
  serverExternalPackages: ["@electric-sql/pglite", "web-push"],
  // content/ is read at runtime by server code; make sure Vercel ships it.
  outputFileTracingIncludes: { "/**": ["./content/**/*", "./drizzle/**/*"] },
  images: { formats: ["image/avif", "image/webp"] },
  // Transport is part of the Getting There page now; old links (notifications, bookmarks) land on its section.
  async redirects() {
    return [
      { source: "/transport", destination: "/travel#transport", permanent: false },
      // "Your party" is part of "Your profile" now; old links (notifications, bookmarks) land there.
      { source: "/party", destination: "/profile", permanent: false },
    ];
  },
};

export default nextConfig;
