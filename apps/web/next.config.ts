import type { NextConfig } from "next";

const config: NextConfig = {
  output: "export",
  transpilePackages: ["@pikka/protocol"],
};

export default config;
