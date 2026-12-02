import { ImageResponse } from "next/og";

/** Shared look for 1080x1920 story images (matches app/opengraph-image.tsx). */
export const RED = "#a8312c";
export const INK = "#1b1c1f";
export const PAPER = "#f7f6f3";
export const MUTED = "#6b6a66";
export const TRACK = "#e4e1da";

export function StoryLogo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path
        fill={RED}
        d="M12 6.2c-1.9-1.6-4.6-2.4-7.6-2.2v12.6c3-.2 5.7.6 7.6 2.2 1.9-1.6 4.6-2.4 7.6-2.2V4c-3-.2-5.7.6-7.6 2.2Z"
      />
      <path
        fill="none"
        stroke={RED}
        strokeWidth="1.4"
        strokeLinecap="round"
        d="M2.6 6.4v12c3.6-.3 6.8.5 9.4 2.3 2.6-1.8 5.8-2.6 9.4-2.3v-12"
      />
    </svg>
  );
}

/** Logo on top, URL pill at the bottom, content centred (inside Instagram's safe area). */
export function storyImage(children: React.ReactNode, footer?: string) {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "space-between",
          background: PAPER,
          color: INK,
          padding: "260px 90px 250px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <StoryLogo size={72} />
          <div style={{ fontSize: 44, fontWeight: 700, letterSpacing: 4 }}>LOREBOOK</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>{children}</div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 22 }}>
          {footer && <div style={{ display: "flex", fontSize: 36, color: MUTED }}>{footer}</div>}
          <div
            style={{
              display: "flex",
              padding: "18px 40px",
              borderRadius: 999,
              background: RED,
              color: "#fff",
              fontSize: 36,
            }}
          >
            lorebook.joanathan.in
          </div>
        </div>
      </div>
    ),
    { width: 1080, height: 1920, headers: { "Cache-Control": "private, no-store" } },
  );
}

export function clip(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
