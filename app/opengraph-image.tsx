import { ImageResponse } from "next/og";

/**
 * The card shown when a LoreBook link is shared. Apps crop it differently:
 * WhatsApp/LinkedIn/X show the full 1200x630, Instagram DMs and some chat
 * apps crop to a centred square. Everything sits inside that centre square
 * (the middle 630px), so it reads the same either way.
 */
export const alt = "LoreBook: study from your own notes, cited to the page";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const RED = "#a8312c";
const INK = "#1b1c1f";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#f7f6f3",
          color: INK,
        }}
      >
        <svg width="170" height="170" viewBox="0 0 24 24">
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
        <div style={{ fontSize: 128, lineHeight: 1, letterSpacing: 6, marginTop: 18, fontWeight: 700 }}>LORE</div>
        <div style={{ fontSize: 30, letterSpacing: 24, marginTop: 14, marginLeft: 24 }}>BOOK</div>
        <div
          style={{
            display: "flex",
            marginTop: 40,
            padding: "12px 28px",
            borderRadius: 999,
            background: RED,
            color: "#fff",
            fontSize: 30,
          }}
        >
          Study from your own notes
        </div>
      </div>
    ),
    size,
  );
}
