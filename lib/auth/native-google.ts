"use client";

import { createClient } from "@/lib/supabase/client";

/**
 * Google sign-in inside the Android app. The web button (Google Identity
 * Services) opens Chrome from the WebView and never returns, so the app's
 * native GoogleAuth plugin asks Android for the ID token instead.
 */

type GoogleAuthPlugin = {
  signIn(options: { clientId: string; nonce: string }): Promise<{ idToken: string }>;
};

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
  Plugins?: { GoogleAuth?: GoogleAuthPlugin };
};

function capacitor(): CapacitorGlobal | undefined {
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function hasNativeGoogleSignIn(): boolean {
  const cap = capacitor();
  return Boolean(cap?.isNativePlatform?.() && cap.isPluginAvailable?.("GoogleAuth") && cap.Plugins?.GoogleAuth);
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

type Result = { signedIn: boolean; error: string | null };

/** Closing the account picker gives signedIn false with no error. */
export async function signInWithNativeGoogle(): Promise<Result> {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const plugin = capacitor()?.Plugins?.GoogleAuth;
  if (!clientId || !plugin) return { signedIn: false, error: "Google sign-in isn't available in this version of the app." };

  // Google puts the hashed nonce in the token; Supabase checks the raw one against it.
  const nonce = await makeNonce();
  let idToken: string;
  try {
    ({ idToken } = await plugin.signIn({ clientId, nonce: nonce.hashed }));
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "canceled") return { signedIn: false, error: null };
    const message = err instanceof Error && err.message ? `Google sign-in failed: ${err.message}` : "Google sign-in failed.";
    return { signedIn: false, error: message };
  }

  const { error } = await createClient().auth.signInWithIdToken({
    provider: "google",
    token: idToken,
    nonce: nonce.raw,
  });
  return error ? { signedIn: false, error: error.message } : { signedIn: true, error: null };
}
