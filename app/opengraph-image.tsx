import { ImageResponse } from "next/og";
import { SITE_DESCRIPTION } from "@/lib/site";

/** The card shown when a LoreBook link is shared (WhatsApp, LinkedIn, Discord, X). */
export const alt = "LoreBook: study from your own course material";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "80px 96px",
          background: "#f7f6f3",
          color: "#1b1c1f",
          fontFamily: "Georgia, serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
          <svg width="150" height="150" viewBox="0 0 24 24">
            <path
              fill="#a8312c"
              d="M12 6.2c-1.9-1.6-4.6-2.4-7.6-2.2v12.6c3-.2 5.7.6 7.6 2.2 1.9-1.6 4.6-2.4 7.6-2.2V4c-3-.2-5.7.6-7.6 2.2Z"
            />
            <path
              fill="none"
              stroke="#a8312c"
              strokeWidth="1.4"
              strokeLinecap="round"
              d="M2.6 6.4v12c3.6-.3 6.8.5 9.4 2.3 2.6-1.8 5.8-2.6 9.4-2.3v-12"
            />
          </svg>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 150, lineHeight: 1, letterSpacing: 4 }}>LORE</div>
            <div style={{ fontSize: 34, letterSpacing: 26, marginTop: 10, marginLeft: 6 }}>BOOK</div>
          </div>
        </div>
        <div style={{ marginTop: 56, fontSize: 36, lineHeight: 1.35, color: "#55565c", maxWidth: 940 }}>
          {SITE_DESCRIPTION}
        </div>
      </div>
    ),
    size,
  );
}
