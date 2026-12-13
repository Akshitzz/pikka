import type { NextConfig } from "next";

const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  devIndicators: false,
  transpilePackages: ["@pikka/protocol"],
};

export default config;
