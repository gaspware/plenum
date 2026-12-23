import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // The preview shares a site with Plenum, so it must not be able to frame Plenum's pages.
  headers: async () => [
    { source: "/:path*", headers: [
      { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ] },
  ],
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
