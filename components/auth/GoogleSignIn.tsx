"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Google sign-in through Google Identity Services (button + One Tap).
 *
 * The old flow (signInWithOAuth) redirected through Supabase's own domain,
 * so Google's consent screen named `<ref>.supabase.co`. GIS runs on this
 * origin and hands back an ID token, which Supabase verifies with
 * signInWithIdToken. The account is the same Google identity either way.
 *
 * Renders nothing and calls `onUnavailable` when the client ID is missing or
 * the GIS script can't load, so the caller can show the redirect fallback.
 */

interface CredentialResponse {
  credential: string;
}

interface GoogleId {
  initialize(config: {
    client_id: string;
    callback: (response: CredentialResponse) => void;
    nonce: string;
    use_fedcm_for_prompt?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: "signin" | "signup" | "use";
    ux_mode?: "popup";
  }): void;
  renderButton(
    parent: HTMLElement,
    options: Record<string, string | number>,
  ): void;
  prompt(): void;
  cancel(): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

const GIS_SRC = "https://accounts.google.com/gsi/client";

function loadGis(): Promise<GoogleId> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  return new Promise((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SRC}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = GIS_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    const timeout = setTimeout(() => reject(new Error("Google sign-in timed out loading")), 8000);
    script.addEventListener("load", () => {
      clearTimeout(timeout);
      if (window.google?.accounts?.id) resolve(window.google.accounts.id);
      else reject(new Error("Google sign-in failed to initialise"));
    });
    script.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("Google sign-in script was blocked"));
    });
  });
}

async function makeNonce(): Promise<{ raw: string; hashed: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const raw = btoa(String.fromCharCode(...bytes));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return { raw, hashed };
}

/** Only same-site relative paths; anything else falls back to the dashboard. */
function safeRedirect(path: string): string {
  return path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\")
    ? path
    : "/dashboard";
}

export function GoogleSignIn({
  redirectTo,
  mode,
  onUnavailable,
  onError,
}: {
  redirectTo: string;
  mode: "signin" | "signup";
  onUnavailable: () => void;
  onError: (message: string | null) => void;
}) {
  const buttonRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

  useEffect(() => {
    if (!clientId) {
      onUnavailable();
      return;
    }
    let cancelled = false;
    let gis: GoogleId | null = null;
    let observer: MutationObserver | null = null;
    let fallback: ReturnType<typeof setTimeout> | undefined;

    // GIS draws a plain placeholder first, then swaps in its iframe with
    // Google's own font. Stay invisible until the iframe has loaded so only
    // the final button shows. The timeout keeps it from staying hidden.
    const revealWhenLoaded = (container: HTMLElement) => {
      const show = () => {
        if (!cancelled) setReady(true);
      };
      fallback = setTimeout(show, 1500);
      const watch = (frame: HTMLIFrameElement) => frame.addEventListener("load", show, { once: true });
      const existing = container.querySelector("iframe");
      if (existing) return watch(existing);
      observer = new MutationObserver(() => {
        const frame = container.querySelector("iframe");
        if (frame) {
          observer?.disconnect();
          watch(frame);
        }
      });
      observer.observe(container, { childList: true, subtree: true });
    };

    const setup = async () => {
      try {
        gis = await loadGis();
        if (cancelled || !buttonRef.current) return;

        // One nonce per attempt: Google embeds the hash in the ID token and
        // Supabase checks the raw value against it, so a token can't be replayed.
        let nonce = await makeNonce();

        const handleCredential = async ({ credential }: CredentialResponse) => {
          setBusy(true);
          onError(null);
          const supabase = createClient();
          const { error } = await supabase.auth.signInWithIdToken({
            provider: "google",
            token: credential,
            nonce: nonce.raw,
          });
          if (error) {
            setBusy(false);
            onError(error.message);
            nonce = await makeNonce();
            init();
            return;
          }
          window.location.assign(safeRedirect(redirectTo));
        };

        const init = () => {
          gis!.initialize({
            client_id: clientId,
            callback: handleCredential,
            nonce: nonce.hashed,
            use_fedcm_for_prompt: true,
            cancel_on_tap_outside: true,
            context: mode === "signup" ? "signup" : "signin",
            ux_mode: "popup",
          });
        };

        init();
        if (cancelled) return;
        // Dev StrictMode runs this twice; never stack two buttons.
        buttonRef.current.replaceChildren();
        const width = Math.min(buttonRef.current.offsetWidth || 320, 400);
        gis.renderButton(buttonRef.current, {
          type: "standard",
          theme: document.documentElement.classList.contains("dark") ? "filled_black" : "outline",
          size: "large",
          text: mode === "signup" ? "signup_with" : "continue_with",
          shape: "rectangular",
          logo_alignment: "center",
          width,
        });
        revealWhenLoaded(buttonRef.current);
        gis.prompt();
      } catch {
        if (!cancelled) onUnavailable();
      }
    };

    void setup();
    return () => {
      cancelled = true;
      observer?.disconnect();
      clearTimeout(fallback);
      gis?.cancel();
    };
    // onUnavailable/onError are stable setState-backed callbacks from the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, mode, redirectTo]);

  return (
    <div
      aria-busy={busy}
      style={{
        minHeight: 44,
        display: "flex",
        justifyContent: "center",
        opacity: !ready ? 0 : busy ? 0.6 : 1,
        transition: "opacity 150ms ease-out",
      }}
    >
      {/* color-scheme matches Google's iframe, so dark mode doesn't paint a white box around it. */}
      <div ref={buttonRef} style={{ width: "100%", display: "flex", justifyContent: "center", colorScheme: "light" }} />
    </div>
  );
}
