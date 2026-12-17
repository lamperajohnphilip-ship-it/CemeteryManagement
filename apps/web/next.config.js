/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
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

export default nextConfig;
