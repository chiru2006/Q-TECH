import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DICTS } from "../src/lib/i18n.ts";

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk("src").filter((f) => /\.(tsx?|ts)$/.test(f));
const used = new Set<string>();
for (const f of files) {
  const s = readFileSync(f, "utf8");
  for (const m of s.matchAll(/\bt\(\s*["'`]([a-z_]+\.[a-zA-Z0-9_.]+)["'`]/g)) used.add(m[1]);
  for (const m of s.matchAll(/["'`](err\.[a-z_]+)["'`]/g)) used.add(m[1]);
}
// Keys built at runtime, e.g. t("adm.act." + entry.action): check every value they can take.
for (const k of [...used]) if (k.endsWith(".")) used.delete(k);
const dynamic: Record<string, string[]> = {
  "adm.role.": ["customer", "clerk", "manager", "admin", "superadmin", "unknown"],
  "ai.k.": ["pan", "aadhaar", "voter", "passport", "dl", "photo", "salary_slip", "bank_statement", "utility_bill", "itr", "form16", "form60", "admission", "marksheet", "property", "gold_bill", "unknown"],
  "ai.f.": ["photoNotImage", "photoIsDoc", "photoHasText", "photoShape", "photoOk", "noText", "notSure", "numberOk", "numberMissing", "panNotPerson", "nameOk", "nameMissing"],
  "ai.rv.engine.": ["ocr", "pdf-text", "image"],
  "bank.": ["public", "private", "offDone", "onDone", "pageSubSuper", "pageSubAdmin"],
  "stf.acc.": ["subSuper", "subAdmin", "subManager"],
  "gold.how.": ["1", "2", "3", "4"],
  "ctl.feat.": ["booking", "apply", "aiCheck", "gold", "priority"],
  "prio.k.": ["senior", "disability", "urgent"],
  "ctl.featHelp.": ["booking", "apply", "aiCheck", "gold", "priority"],
  "rep.exp.": ["applications", "tokens", "audit"],
  "err.feature_off.": ["booking", "apply", "aiCheck", "gold", "priority"],
  "home.want.": ["docs", "docsSub", "apply", "applySub", "book", "bookSub", "track", "trackSub"],
  "how.": ["1.t", "1.d", "2.t", "2.d", "3.t", "3.d"],
  "gold.": ["apprForm", "apprRedo"],
  "err.": ["priority_kind", "token_not_found", "counter_paused", "recall_limit", "transfer_same", "clerk_invalid", "same_reviewer", "gold_items_required", "gold_too_many", "gold_type", "gold_karat", "gold_desc", "gold_pieces", "gold_grams", "gold_ornament_limit", "gold_coin_limit"],
  "adm.act.": ["app.submit", "app.resubmit", "app.withdraw", "app.review_start", "app.doc_verify", "app.doc_reject", "app.send_back",
    "app.forward", "app.approve", "app.reject", "app.return", "app.reassign", "queue.call", "queue.skip", "queue.recall", "queue.transfer", "queue.pause", "queue.resume", "queue.priority", "queue.priority_clear", "queue.serve", "queue.no_show",
    "staff.create", "staff.disable", "staff.enable", "staff.reset", "auth.login", "auth.login_failed", "auth.otp_failed", "auth.locked", "auth.logout", "auth.timeout",
    "service.create", "service.update", "service.docs", "service.activate", "service.deactivate", "service.delete",
    "bank.gold_rate", "app.appraise", "bank.feature", "branch.hours", "branch.holiday_add", "branch.holiday_remove", "report.export", "bank.activate", "bank.deactivate", "branch.create", "branch.activate", "branch.deactivate"],
  "adm.det.": ["wrong_password", "unknown_account", "disabled"],
  "adm.det.rec.": ["approve", "reject"],
  "stf.q.st.": ["waiting", "served", "no_show"],
  "stf.ck.": ["pending", "verified", "rejected"],
  "stf.by.": ["citizen", "clerk", "manager", "system"],
  "stf.r.": ["blurry", "wrong_doc", "name_mismatch", "expired", "incomplete", "not_attested"],
  "app.f.": ["male", "female", "other"],
  "stf.": ["brand", "loginTitle", "loginSub"],
  "ast.": ["draft", "submitted", "under_review", "action_required", "forwarded", "approved", "rejected", "withdrawn"],
  "adm.fld.": ["prefix", "name", "department", "description", "fee", "processingDays", "avgMinutes"],
};
for (const [prefix, vals] of Object.entries(dynamic)) for (const v of vals) used.add(prefix + v);
let bad = 0;
for (const lang of ["en", "hi", "kn"] as const) {
  const missing = [...used].filter((k) => !(k in DICTS[lang]));
  if (missing.length) { bad++; console.log(lang, "MISSING:", missing.join(", ")); }
}
const enKeys = Object.keys(DICTS.en);
for (const lang of ["hi", "kn"] as const) {
  const miss = enKeys.filter((k) => !(k in DICTS[lang]));
  const extra = Object.keys(DICTS[lang]).filter((k) => !(k in DICTS.en));
  if (miss.length || extra.length) { bad++; console.log(lang, "differs from en. missing:", miss, "extra:", extra); }
  // translation left identical to English is a likely untranslated string
  const same = enKeys.filter((k) => DICTS[lang][k] === DICTS.en[k] && /[a-z]{4}/i.test(DICTS.en[k]) && !["foot.text"].includes(k));
  if (same.length) console.log(lang, "identical to English (check):", same.join(", "));
}
console.log(`keys used in code: ${used.size}, per-language keys: ${enKeys.length}`);
console.log(bad ? "I18N FAIL" : "I18N OK");
process.exit(bad ? 1 : 0);
