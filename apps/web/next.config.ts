import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Shared workspace packages are TypeScript source; Next compiles them.
  transpilePackages: ["@repo/core"],
  // forbidden() for 403 responses (spec 12.1).
  experimental: { authInterrupts: true },
  // Dev-only badge; bottom-left would cover the sidebar's theme switch.
  devIndicators: { position: "bottom-right" },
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
