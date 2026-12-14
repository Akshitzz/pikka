import type { NextConfig } from "next";

const config: NextConfig = {
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"] } } },
  output: "export",
  trailingSlash: true,
  devIndicators: false,
  transpilePackages: ["@pikka/protocol"],
};

export default config;
