import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Lampiran maksimum 20 MB (MAX_ATTACHMENT_SIZE_MB) + overhead multipart
    serverActions: { bodySizeLimit: "21mb" },
    proxyClientMaxBodySize: "21mb",
  },
  serverExternalPackages: ["exceljs"],
};

export default nextConfig;
