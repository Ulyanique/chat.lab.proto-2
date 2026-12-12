import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A trusted preview proxy needs to load dev assets and connect to HMR.
  allowedDevOrigins: process.env.DEV_ORIGIN_HOST ? [process.env.DEV_ORIGIN_HOST] : [],
  // Build files must not include local conversations, backups or the tool workspace.
  outputFileTracingExcludes: { "/*": ["./data/**/*"] },
  // Heavy parsers are loaded by Node at runtime instead of being bundled.
  serverExternalPackages: ["unpdf", "mammoth", "pg"],
};

export default nextConfig;
