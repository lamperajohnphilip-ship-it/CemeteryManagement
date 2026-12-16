/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@repo/portal-shared'],
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  async redirects() {
    return [
      {
        source: '/admin',
        destination: '/admin/cemetery-overview',
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
