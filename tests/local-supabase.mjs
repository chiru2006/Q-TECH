// A stand-in for Supabase's API on this computer, for browser tests of the real backend without an account.
// It answers exactly the one call the app makes: POST /rest/v1/rpc/qt_api, run as the "anon" role.
// Usage: QT_PG_DB=<database> node tests/local-supabase.mjs   (port 54321; needs a Postgres with supabase/qtech.sql loaded)
import http from "node:http";
import pg from "pg";

const pool = new pg.Pool({
  host: process.env.QT_PG_HOST ?? "/tmp/pgsock",
  port: Number(process.env.QT_PG_PORT ?? 54329),
  user: process.env.QT_PG_USER ?? "postgres",
  database: process.env.QT_PG_DB ?? "qt_e2e",
  max: 4,
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
    if (req.method !== "POST" || req.url !== "/rest/v1/rpc/qt_api") return res.writeHead(404, cors).end();
    let body = "";
    for await (const chunk of req) body += chunk;
    const c = await pool.connect();
    try {
      const { method, token, args, client } = JSON.parse(body);
      await c.query("begin; set local role anon");
      const r = await c.query("select public.qt_api($1, $2, $3::jsonb, $4) as r", [method, token, JSON.stringify(args ?? {}), client]);
      await c.query("commit");
      res.writeHead(200, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify(r.rows[0].r));
    } catch (e) {
      await c.query("rollback").catch(() => {});
      console.error(e.message);
      res.writeHead(400, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ message: e.message }));
    } finally {
      c.release();
    }
  })
  .listen(54321, () => console.log("local Supabase stand-in on http://localhost:54321"));
