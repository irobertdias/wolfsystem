/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    '/api/pericia/*/arquivo': ['./app/lib/pericia/ficha-modelo.xlsx'],
  },
};

export default nextConfig;
