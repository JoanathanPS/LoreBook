"use client";

import { useEffect, useState } from "react";

// Client-side navigations bypass the service worker's offline page, so when
// the connection drops mid-session taps just stall. Say so, and offer a retry.
export function OfflineBanner() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-[100] mx-auto flex max-w-md items-center gap-3 rounded-full bg-foreground px-4 py-2 text-sm text-background shadow-lg"
      style={{ marginBottom: "env(safe-area-inset-bottom)" }}
    >
      <span className="flex-1">You&apos;re offline. Pages won&apos;t load until you reconnect.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="min-h-9 rounded-full bg-primary px-3 font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        Retry
      </button>
    </div>
  );
}
