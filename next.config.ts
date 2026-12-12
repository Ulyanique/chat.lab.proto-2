import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Heavy parsers are loaded by Node at runtime instead of being bundled.
  serverExternalPackages: ["unpdf", "mammoth", "pg"],
};

export default nextConfig;
