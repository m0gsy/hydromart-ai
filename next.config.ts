import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The image runs `node server.js` from .next/standalone (Dockerfile, AI-2).
  output: 'standalone',
};

export default nextConfig;
