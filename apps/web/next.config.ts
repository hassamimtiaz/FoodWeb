import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Shared workspace packages are TypeScript source; Next compiles them.
  transpilePackages: ["@repo/core"],
  // forbidden() for 403 responses (spec 12.1).
  experimental: { authInterrupts: true },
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
