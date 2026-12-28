import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Next.js would otherwise write its own AGENTS.md into the project.
  agentRules: false,
  // Its button covers the bottom of the panel.
  devIndicators: false,
};

export default config;
