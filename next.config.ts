import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["sharp", "bullmq", "ioredis"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
