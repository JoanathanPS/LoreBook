"use client";

import { useSyncExternalStore } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics/track";

type Place = "app" | "iphone" | "other";

function place(): Place {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return "app";
  const ua = navigator.userAgent;
  // iPads call themselves Macs; only they have touch.
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iphone";
  return "other";
}

const never = () => () => {};

/** Null while rendering on the server, where the device isn't known. */
function usePlace(): Place | null {
  return useSyncExternalStore(never, place, () => null);
}

/** Account menu item. Hidden inside the Android app and on iPhones, where the file is no use. */
export function InstallMenuItem({ className }: { className: string }) {
  if (usePlace() !== "other") return null;
  return (
    <a href="/download" className={className} onClick={() => track("android_download", { from: "menu" })}>
      <Download size={14} /> Install on Android
    </a>
  );
}

export function InstallCard({ cardClass, titleClass }: { cardClass: string; titleClass: string }) {
  if (usePlace() !== "other") return null;
  return (
    <div className={cardClass} id="install">
      <div className={titleClass}>
        <Download size={18} className="text-primary" />
        <span>Android app</span>
      </div>
      <p className="text-muted-foreground mb-3 text-sm">
        Open this page on your Android phone and download the app. When Android asks, allow installs from your browser, then
        open the file.
      </p>
      <Button
        render={<a href="/download" onClick={() => track("android_download", { from: "settings" })} />}
        nativeButton={false}
        variant="outline"
      >
        <Download />
        Install on Android
      </Button>
    </div>
  );
}
