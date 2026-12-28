import type { NextConfig } from 'next';

const development = process.env.NODE_ENV === 'development';
const MAP = 'https://tiles.openfreemap.org';

/**
 * The page may only load its own files and the map. If a place name or a text ever got past React as
 * code, it still couldn't fetch anything else or send anything away. Inline scripts have to stay
 * allowed, because Next.js puts its own into pages that are built ahead of time.
 */
const policy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${MAP}`,
  `connect-src 'self' ${MAP}${development ? ' ws:' : ''}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Next.js would otherwise write its own AGENTS.md into the project.
  agentRules: false,
  // Its button covers the bottom of the panel.
  devIndicators: false,
  headers: () =>
    Promise.resolve([
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: policy },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]),
};

export default config;
