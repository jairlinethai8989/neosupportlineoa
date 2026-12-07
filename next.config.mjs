import withBundleAnalyzer from '@next/bundle-analyzer';

const analyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  /* config options here */
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.line-scdn.net',
      },
      {
        protocol: 'https',
        hostname: 'sprofile.line-scdn.net',
      },
    ],
  },
  reactStrictMode: true,
  // Strict type checking enabled for production safety
  typescript: {
    ignoreBuildErrors: false,
  },
  experimental: {
    // Auto-transform barrel imports to direct imports at build time.
    // lucide-react has 1,583 modules — this reduces cold start by ~40%
    // and dev boot by ~2-3s without touching any import statements.
    optimizePackageImports: ['lucide-react', 'recharts', '@line/liff'],
    // Keep Client Router Cache warm for 30s on dynamic routes so back-and-forth
    // navigation feels instant while Realtime Broadcast / SWR refreshes live data.
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },
  // Secure by Default HTTP headers (ISO/IEC 27001 IP-MS-15 5.3)
  async headers() {
    const commonSecurityHeaders = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'X-DNS-Prefetch-Control', value: 'on' },
    ];

    return [
      {
        // Staff/Admin workspace routes: strictly disallow framing
        source: '/((?!portal|survey|hospital|escalate).*)',
        headers: [
          ...commonSecurityHeaders,
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
      {
        // Public LINE LIFF / Hospital / Escalation routes: allow LINE LIFF iframe host
        source: '/(portal|survey|hospital|escalate)/:path*',
        headers: [
          ...commonSecurityHeaders,
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'self' https://liff.line.me https://*.line.me",
          },
        ],
      },
    ];
  },
};

export default analyzer(nextConfig);
