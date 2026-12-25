import type { NextConfig } from "next";

// The Android app file that /download hands out. Update it with each release.
const ANDROID_APK = "https://github.com/JoanathanPS/LoreBook/releases/download/v1.0.0/LoreBook-v1.0.apk";

const nextConfig: NextConfig = {
  // pdfjs-dist (via pdf-parse) dynamically resolves its worker file at
  // runtime — Turbopack can't trace that, so keep it un-bundled and let
  // Node require it natively instead.
  serverExternalPackages: ["pdf-parse", "pdfjs-dist", "ffmpeg-static"],
  // The ingest worker runs ffmpeg for direct video links; ship the binary
  // only with the routes that run the worker.
  outputFileTracingIncludes: {
    "/api/ingest/tick": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/documents": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/documents/link": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/documents/media": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/documents/[id]/process": ["./node_modules/ffmpeg-static/ffmpeg*"],
  },
  // PostHog goes through our own domain so ad blockers don't drop events.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: "https://us-assets.i.posthog.com/static/:path*" },
      { source: "/ingest/array/:path*", destination: "https://us-assets.i.posthog.com/array/:path*" },
      { source: "/ingest/:path*", destination: "https://us.i.posthog.com/:path*" },
    ];
  },
  async redirects() {
    return [
      { source: "/download", destination: ANDROID_APK, permanent: false },
      // The 1v1 Quiz battle was replaced by the Live quiz.
      { source: "/battle", destination: "/live", permanent: true },
      { source: "/battle/:path*", destination: "/live", permanent: true },
    ];
  },
};

export default nextConfig;
