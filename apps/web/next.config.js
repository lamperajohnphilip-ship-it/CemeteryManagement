function extractHost(urlOrHost) {
  if (!urlOrHost || typeof urlOrHost !== 'string') return null;
  const trimmed = urlOrHost.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).host;
  } catch {
    return null;
  }
}

const isDev = process.env.NODE_ENV !== 'production';

const configuredAllowedOrigins = [
  extractHost(process.env.NEXT_PUBLIC_APP_URL),
  extractHost(process.env.NEXT_PUBLIC_ADMIN_PORTAL_URL),
  extractHost(process.env.NEXT_PUBLIC_PUBLIC_PORTAL_URL),
  extractHost(process.env.VERCEL_URL),
  ...(process.env.SERVER_ACTION_ALLOWED_ORIGINS || '')
    .split(',')
    .map((v) => extractHost(v)),
  ...(isDev
    ? [
        'localhost:3000',
        '127.0.0.1:3000',
        'localhost:3001',
        '127.0.0.1:3001',
        '192.168.*.*:3000',
        '192.168.*.*:3001',
        '10.*.*.*:3000',
        '172.*.*.*:3000',
        '*.local:3000',
        '*.devtunnels.ms',
        '*.app.github.dev',
        '*.trycloudflare.com',
        '*.ngrok-free.app',
        '*.ngrok.io',
      ]
    : []),
].filter(Boolean);

const uniqueAllowedOrigins = Array.from(new Set(configuredAllowedOrigins));

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@repo/portal-shared'],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.public.blob.vercel-storage.com',
      },
    ],
  },
  ...(isDev ? { allowedDevOrigins: uniqueAllowedOrigins } : {}),
  experimental: {
    // Allow large shared cemetery map JSON payloads (containing base64 grave photos) through proxy.ts without truncation
    proxyClientMaxBodySize: '100mb',
    serverActions: {
      bodySizeLimit: '25mb',
      allowedOrigins: uniqueAllowedOrigins,
    },
  },
  async redirects() {
    return [
      {
        source: '/admin',
        destination: '/admin/dashboard',
        permanent: false,
      },
      {
        source: '/admin/cemetery-overview',
        destination: '/admin/dashboard',
        permanent: true,
      },
      {
        source: '/dashboard',
        destination: '/home',
        permanent: true,
      },
    ];
  },
};

module.exports = nextConfig;
