import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfjs-dist (via pdf-parse) dynamically resolves its worker file at
  // runtime — Turbopack can't trace that, so keep it un-bundled and let
  // Node require it natively instead.
  serverExternalPackages: ["pdf-parse", "pdfjs-dist"],
  // The 1v1 Quiz battle was replaced by the Live quiz.
  async redirects() {
    return [
      { source: "/battle", destination: "/live", permanent: true },
      { source: "/battle/:path*", destination: "/live", permanent: true },
    ];
  },
};

export default nextConfig;
