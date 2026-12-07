import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The image runs `node server.js` from .next/standalone (Dockerfile, AI-2).
  output: 'standalone',
  // A prospectus PDF (up to MAX_PDF_BYTES, 20 MB, src/lib/crm/pdf.ts) travels in a server action's
  // body, which Next cuts at 1 MB by default. The limit stays above MAX_PDF_BYTES (pdf.test.ts)
  // with room for the form's other fields.
  experimental: { serverActions: { bodySizeLimit: '21mb' } },
  // No page of this app belongs in another site's frame: the authenticator step and sign-out
  // must not be clickable through someone else's page. The proxy may add a fuller policy.
  async headers() {
    return [
      {
        // Not the public site (/situs) nor the public document pages (/dok, AI-24b): their handlers set their own full header set, and a rule here would replace
        // their same-name headers (the site CSP) with this one. Anchored: /situsx and /situs-foo keep the rule.
        // Nor the staff preview of a site page, which the CMS editor frames from its own origin (AI-15 S2).
        // Nor the public booking page (/jadwal/<token>, SA-6), which sets its own CSP and headers.
        source: '/:path((?!situs(?:/|$)|dok(?:/|$)|jadwal(?:/|$)|kelola-situs/[a-z]+/pratinjau$).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
      {
        // AI-18b: a video file opened on its own runs nothing, whatever its bytes (it is also typed and nosniff). A later
        // rule replaces the same header of an earlier one, so this policy is the whole of it here.
        source: '/api/video/:path*',
        headers: [{ key: 'Content-Security-Policy', value: "sandbox; default-src 'none'; frame-ancestors 'none'" }],
      },
    ];
  },
};

export default nextConfig;
