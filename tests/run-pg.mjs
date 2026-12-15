// Runs the data tests against the real backend (a throwaway Postgres database per test file).
// Needs a local Postgres: by default the socket /tmp/pgsock, port 54329, user postgres
// (change with QT_PG_HOST / QT_PG_PORT / QT_PG_USER). See README "Testing the backend".
import { spawnSync } from "node:child_process";
let code = 0;
for (const t of ["api", "admin", "apps", "staff", "gold", "control", "queue", "security", "mail", "secure", "stage16", "stage18", "stage19", "stage20", "stage21"]) {
  console.log(`\n=== ${t} (real backend) ===`);
  const r = spawnSync("npx", ["tsx", `tests/${t}.test.ts`], { stdio: "inherit", shell: true, env: { ...process.env, QT_BACKEND: "pg" } });
  if (r.status !== 0) code = 1;
}
process.exit(code);
