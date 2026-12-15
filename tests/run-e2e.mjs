// Builds, starts `vite preview` itself, runs all browser suites, then stops the server.
import { spawn, spawnSync } from "node:child_process";

// The on-device reader's files (public/ocr) are copied in first, as `npm run build` does.
const copy = spawnSync("node", ["scripts/copy-ocr.mjs"], { stdio: "inherit" });
if (copy.status !== 0) process.exit(copy.status ?? 1);
const build = spawnSync("npx", ["vite", "build"], { stdio: "inherit", shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);

const server = spawn("npx", ["vite", "preview", "--port", "4173", "--strictPort"], { stdio: "ignore", shell: true });
const stop = () => { try { process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]) : server.kill("SIGTERM"); } catch {} };
process.on("exit", stop);

let up = false;
for (let i = 0; i < 40 && !up; i++) {
  try { up = (await fetch("http://localhost:4173/")).ok; } catch { await new Promise((r) => setTimeout(r, 500)); }
}
if (!up) { console.error("Preview server did not start on port 4173 (is it already in use?)"); stop(); process.exit(1); }

let code = 0;
const all = ["tests/e2e.mjs", "tests/e2e2.mjs", "tests/e2e3.mjs", "tests/e2e4.mjs", "tests/e2e5.mjs", "tests/e2e6.mjs", "tests/e2e7.mjs", "tests/e2e8.mjs", "tests/e2e9.mjs", "tests/e2e10.mjs", "tests/e2e11.mjs", "tests/e2e12.mjs", "tests/e2e13.mjs"];
// node tests/run-e2e.mjs 2 4   runs only e2e2 and e2e4
const pickArg = process.argv.slice(2);
for (const file of pickArg.length ? all.filter((f) => pickArg.some((n) => f === `tests/e2e${n === "1" ? "" : n}.mjs`)) : all) {
  console.log("\n=== " + file + " ===");
  const r = spawnSync("node", [file], { stdio: "inherit" });
  if (r.status !== 0) code = 1;
}
stop();
process.exit(code);
