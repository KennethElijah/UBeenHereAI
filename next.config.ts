import type { NextConfig } from "next";

// Set by .github/workflows/deploy.yml: GitHub Pages serves plain files from a sub-path (/repository-name)
const pagesExport: NextConfig =
  process.env.GITHUB_PAGES === "true"
    ? {
        output: "export",
        basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
        trailingSlash: true,
        images: { unoptimized: true },
        // Next.js cannot combine these with a static export
        cacheComponents: false,
        partialPrefetching: false,
      }
    : {};

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
  },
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
  ...pagesExport,
};

export default nextConfig;
