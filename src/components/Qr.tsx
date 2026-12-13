import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useT } from "../lib/i18n";

/** Real, scannable QR code generated in the browser. */
export function Qr({ value, size = 176 }: { value: string; size?: number }) {
  const { t } = useT();
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: "M" })
      .then((u: string) => alive && setSrc(u))
      .catch(() => alive && setSrc(""));
    return () => {
      alive = false;
    };
  }, [value, size]);
  return src ? (
    <img src={src} alt={t("tok.qr")} width={size} height={size} className="rounded-xl bg-white p-1" />
  ) : (
    <div style={{ width: size, height: size }} className="animate-pulse rounded-xl bg-slate-200 dark:bg-slate-700" />
  );
}
