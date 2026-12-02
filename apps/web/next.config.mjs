/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  transpilePackages: ["@quota/core"],
  serverExternalPackages: ["better-sqlite3"],
  // Next.js clones request bodies for middleware before the usage import can validate them.
  experimental: { middlewareClientMaxBodySize: "16mb" },
};

export default nextConfig;
