// Joins supabase/001..007 into supabase/qtech.sql: one file to paste into the Supabase SQL editor.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const dir = new URL("../supabase/", import.meta.url);
const parts = readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
const head = `-- Q-Tech: the whole backend in one file. Paste it into Supabase > SQL Editor and press Run.
-- Safe to run again on the same project (it updates functions and keeps your data).
-- Built from: ${parts.join(", ")}
`;
writeFileSync(new URL("qtech.sql", dir), head + parts.map((f) => `\n-- ======================== ${f}\n` + readFileSync(new URL(f, dir), "utf8")).join("") +
  "\n-- Tell Supabase's API to pick up the new function straight away.\nnotify pgrst, 'reload schema';\n");
console.log("supabase/qtech.sql from " + parts.length + " parts");
