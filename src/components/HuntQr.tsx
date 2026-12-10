"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { huntPath } from "@/lib/hunt";

/**
 * A treasure hunt code's QR (an SVG of this site's /hunt/<token> link). Drawn in the browser so the link uses the
 * address the admin is on — the live site's when printed from it. Ink on transparent, so it sits on the page's paper.
 */
export function HuntQr({ token, className, label }: { token: string; className?: string; label: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    QRCode.toString(`${window.location.origin}${huntPath(token)}`, {
      type: "svg",
      errorCorrectionLevel: "M",
      margin: 1,
      color: { dark: "#2b2622", light: "#0000" },
    })
      .then((s) => {
        if (!cancelled) setSvg(s);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);
  return (
    <div
      role="img"
      aria-label={label}
      className={`aspect-square [&>svg]:h-full [&>svg]:w-full ${className ?? ""}`}
      data-testid="hunt-qr"
      data-token={token}
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}
