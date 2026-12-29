import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  transpilePackages: ['react-map-gl', 'mapbox-gl'],
};

export default nextConfig;
