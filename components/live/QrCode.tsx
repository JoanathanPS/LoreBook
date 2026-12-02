"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** A QR code drawn locally (no third-party image service sees the URL). */
export function QrCode({ value, size = 220, className }: { value: string; size?: number; className?: string }) {
  const [svg, setSvg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1b1c1f", light: "#ffffff" } })
      .then((s) => alive && setSvg(s))
      .catch(() => alive && setSvg(null));
    return () => {
      alive = false;
    };
  }, [value]);

  if (!svg) return <div className={className} style={{ width: size, height: size }} aria-hidden />;
  return (
    <div
      className={className}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`QR code for ${value}`}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
