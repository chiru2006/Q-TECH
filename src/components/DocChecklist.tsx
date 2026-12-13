import { useT, pick } from "../lib/i18n";
import { fmtNum } from "../lib/format";
import type { RequiredDoc } from "../lib/types";

export { toBlocks, type Block } from "../lib/requirements";
import { toBlocks } from "../lib/requirements";

/** A group counts as ONE requirement (the citizen gives any one document from it). */
export function countRequirements(docs: RequiredDoc[]) {
  const blocks = toBlocks(docs);
  const m = blocks.filter((b) => (b.kind === "single" ? b.doc.mandatory : b.mandatory)).length;
  return { mandatory: m, optional: blocks.length - m };
}

function Badge({ mandatory, any }: { mandatory: boolean; any?: boolean }) {
  const { t } = useT();
  const text = any ? (mandatory ? t("doc.mandatoryAny") : t("doc.optionalAny")) : mandatory ? t("doc.mandatory") : t("doc.optional");
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        mandatory
          ? "bg-brand-100 text-brand-700 dark:bg-brand-700/30 dark:text-sky-200"
          : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
      }`}
    >
      {text}
    </span>
  );
}

function Num({ children }: { children: React.ReactNode }) {
  // A plain number, like an official printed checklist. Not a tick: nothing has been done yet.
  return (
    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-300 text-xs font-semibold text-slate-600 dark:border-slate-600 dark:text-slate-300">
      {children}
    </span>
  );
}

function Details({ doc }: { doc: RequiredDoc }) {
  const { t, lang } = useT();
  const instr = pick(doc.instructions, lang);
  return (
    <>
      {instr && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{instr}</p>}
      <p className="mt-1 text-xs text-slate-500">
        {t("doc.types", { types: doc.types.map((x) => x.toUpperCase()).join(", ") })} ·{" "}
        {t("doc.maxSize", { mb: fmtNum(doc.maxMb, lang) })}
      </p>
    </>
  );
}

/** The citizen's view of a document list. Used on "Check documents" and in the admin preview. */
export function DocChecklist({ docs }: { docs: RequiredDoc[] }) {
  const { t, lang } = useT();
  if (docs.length === 0) return <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">{t("doc.noDocs")}</p>;
  return (
    <ol className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
      {toBlocks(docs).map((b, i) =>
        b.kind === "single" ? (
          <li key={b.doc.id} className="flex gap-3 py-4" data-testid="doc-row">
            <Num>{fmtNum(i + 1, lang)}</Num>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{pick(b.doc.name, lang)}</span>
                <Badge mandatory={b.doc.mandatory} />
                {b.doc.ai && <AiTag />}
              </div>
              <Details doc={b.doc} />
            </div>
          </li>
        ) : (
          <li key={b.id} className="flex gap-3 py-4" data-testid="doc-group">
            <Num>{fmtNum(i + 1, lang)}</Num>
            <div className="min-w-0 flex-1 rounded-2xl border border-dashed border-brand-500/50 bg-brand-50/60 p-4 dark:bg-brand-700/10">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{pick(b.label, lang)}</span>
                <Badge mandatory={b.mandatory} any />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300">{t("doc.anyOneSub")}</p>
              <ul className="mt-1 divide-y divide-slate-200/70 dark:divide-slate-700">
                {b.docs.map((d) => (
                  <li key={d.id} className="flex gap-3 py-3" data-testid="doc-row">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400" />
                    <div className="min-w-0">
                      <span className="font-medium">{pick(d.name, lang)}</span>
                      {d.ai && <AiTag />}
                      <Details doc={d} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ),
      )}
    </ol>
  );
}

/** This document is checked on the citizen's device when it is uploaded. */
function AiTag() {
  const { t } = useT();
  return (
    <span className="ml-1 inline-flex items-center rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-800 dark:bg-violet-900/40 dark:text-violet-200" title={t("ai.badgeHelp")} data-testid="ai-tag">
      {t("ai.badge")}
    </span>
  );
}
