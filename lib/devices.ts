export interface Device {
  id: string;
  user_agent: string;
  signed_in: string;
  last_seen: string;
  is_current: boolean;
}

export interface DeviceLabel {
  name: string;
  phone: boolean;
}

/** "Chrome on Windows" from a browser's user agent. */
export function describeDevice(ua: string): DeviceLabel {
  if (!/^Mozilla\//.test(ua)) return { name: "Unknown device", phone: false };
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Mac OS X/.test(ua)
              ? "Mac"
              : /Linux/.test(ua)
                ? "Linux"
                : null;
  const phone = /iPhone|iPad|Android/.test(ua);
  // The Android app is a WebView, which marks itself "; wv".
  if (/Android.*; wv\)/.test(ua)) return { name: "LoreBook app on Android", phone };
  const browser = /Edg(?:A|iOS)?\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /SamsungBrowser\//.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS\//.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "Browser";
  return { name: os ? `${browser} on ${os}` : browser, phone };
}

export function lastSeen(iso: string, now = Date.now()): string {
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (min < 15) return "Active now";
  if (min < 60) return `Used ${min} minutes ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `Used ${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `Used ${d} ${d === 1 ? "day" : "days"} ago`;
  return `Used on ${new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}`;
}
