/**
 * Ask for the microphone before a voice call connects. Without this, a denied
 * prompt still lets the call join, so the screen says "Listening" to a call
 * that can't hear anything. Returns null when the mic is usable, otherwise a
 * message to show.
 */
export async function checkMicAccess(): Promise<string | null> {
  if (!navigator.mediaDevices?.getUserMedia) {
    return "This browser can't use a microphone. Try Chrome, Edge or Safari.";
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return null;
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      return "LoreBook can't use your microphone. Allow microphone access (on Android: Settings › Apps › LoreBook › Permissions; in a browser: the lock icon in the address bar), then try again.";
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      return "No microphone found. Plug one in or check your device's sound settings, then try again.";
    }
    if (name === "NotReadableError") {
      return "Your microphone is busy in another app. Close it there, then try again.";
    }
    return "Couldn't start your microphone. Try again.";
  }
}
