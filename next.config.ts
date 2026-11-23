import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The image runs `node server.js` from .next/standalone (Dockerfile, AI-2).
  output: 'standalone',
  // No page of this app belongs in another site's frame: the authenticator step and sign-out
  // must not be clickable through someone else's page. The proxy may add a fuller policy.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default nextConfig;
