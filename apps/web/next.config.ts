import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  transpilePackages: ["@treyl/chain", "@treyl/sdk", "@treyl/ui"],
  async rewrites() {
    // Vercel routes /api directly to the Go service before Next.js.
    if (process.env.NODE_ENV !== "development" || process.env.VERCEL) return [];
    return [
      {
        source: "/api/:path*",
        destination: "http://127.0.0.1:8280/api/:path*",
      },
    ];
  },
};
export default config;
