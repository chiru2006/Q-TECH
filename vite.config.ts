import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * The security headers in public/_headers (Netlify reads that file). `vite preview` sends the same ones,
 * so the browser tests run under the real Content-Security-Policy. QT_EXTRA_CONNECT adds a backend address
 * that is not on supabase.co (the local stand-in the cross-device test uses).
 */
function siteHeaders(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(new URL("./public/_headers", import.meta.url), "utf8").split("\n")) {
    const m = line.match(/^\s+([A-Za-z-]+):\s*(.+)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  delete out["Strict-Transport-Security"]; // the preview runs on plain http
  const extra = process.env.QT_EXTRA_CONNECT;
  if (extra && out["Content-Security-Policy"])
    out["Content-Security-Policy"] = out["Content-Security-Policy"].replace("connect-src 'self'", "connect-src 'self' " + extra);
  return out;
}

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  preview: { headers: siteHeaders() },
});
