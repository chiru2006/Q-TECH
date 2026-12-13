import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, FilePlus2, Layers, Plus, Trash2, UploadCloud } from "lucide-react";
import { useT, pick, type Lang } from "../lib/i18n";
import { useApp } from "../lib/context";
import { fmtNum, fmtStamp } from "../lib/format";
import { navigate, useRoute } from "../lib/router";
import {
  adminGetService,
  createService,
  deleteService,
  getDepartments,
  setServiceActive,
  updateServiceDetails,
  updateServiceDocuments,
} from "../lib/api";
import { COMMON_DOCS } from "../lib/seed";
import { ApiError, type AiKind, type AiMode, type FileKind, type L, type RequiredDoc, type Service, type ServiceInput } from "../lib/types";
import { AI_KINDS } from "../lib/docRules";
import { useBanks } from "../components/BankPicker";
import { Button, ErrorBanner, Spinner } from "../components/ui";
import { DocChecklist } from "../components/DocChecklist";
import { useAdmin } from "./AdminApp";
import { StatusPill } from "./ServicesList";

const EMPTY_L: L = { en: "", hi: "", kn: "" };
const rid = (p: string) => p + "-" + Math.random().toString(36).slice(2, 10);
const inputCls =
  "w-full rounded-lg border bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand-500/40 dark:bg-slate-900 dark:text-slate-100";

// ---------------------------------------------------------------- small inputs

/** One piece of text in English (required), Hindi and Kannada. */
function LInput({
  label,
  value,
  onChange,
  error,
  multiline,
  testId,
}: {
  label: string;
  value: L;
  onChange: (v: L) => void;
  error?: string;
  multiline?: boolean;
  testId?: string;
}) {
  const { t } = useT();
  const langs: { k: Lang; label: string }[] = [
    { k: "en", label: t("adm.lang.en") },
    { k: "hi", label: t("adm.lang.hi") },
    { k: "kn", label: t("adm.lang.kn") },
  ];
  const missing = value.en.trim() ? langs.filter((l) => l.k !== "en" && !value[l.k].trim()).map((l) => l.label) : [];
  return (
    <fieldset data-testid={testId}>
      <legend className="mb-1.5 text-sm font-semibold">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {langs.map((l) => {
          const common = {
            "aria-label": `${label} – ${l.label}`,
            value: value[l.k],
            lang: l.k,
            className: `${inputCls} ${l.k === "en" && error ? "border-red-400" : "border-slate-200 dark:border-slate-700"}`,
          };
          return (
            <label key={l.k} className="block">
              <span className="mb-1 block text-xs text-slate-500">{l.label}</span>
              {multiline ? (
                <textarea rows={2} {...common} onChange={(e) => onChange({ ...value, [l.k]: e.target.value })} />
              ) : (
                <input {...common} onChange={(e) => onChange({ ...value, [l.k]: e.target.value })} />
              )}
            </label>
          );
        })}
      </div>
      {error ? (
        <p className="mt-1 text-xs text-red-500">{error}</p>
      ) : missing.length > 0 ? (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
          {t("adm.missingTr", { langs: missing.join(", ") })}
        </p>
      ) : null}
    </fieldset>
  );
}

function NumInput({
  label,
  hint,
  value,
  onChange,
  error,
  id,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  id: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))}
        className={`${inputCls} ${error ? "border-red-400" : "border-slate-200 dark:border-slate-700"}`}
      />
      {error ? <p className="mt-1 text-xs text-red-500">{error}</p> : hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

function Section({ title, sub, children, right }: { title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{title}</h2>
          {sub && <p className="text-sm text-slate-600 dark:text-slate-300">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- page

export function ServiceEditor() {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail, session, base } = useAdmin();
  const id = useRoute().query.get("id") ?? "new";
  const isNew = id === "new";
  const [svc, setSvc] = useState<Service | null>(null);
  const [depts, setDepts] = useState<L[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!isNew);

  const load = useCallback(async () => {
    setError("");
    try {
      setDepts(await getDepartments());
      if (!isNew) setSvc(await adminGetService(id));
      else setSvc(null);
    } catch (e) {
      fail(e, setError);
    } finally {
      setLoading(false);
    }
  }, [id, isNew, fail]);
  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      <div>
        <button onClick={() => navigate(base + "/services")} className="flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline dark:text-sky-300">
          <ArrowLeft className="h-4 w-4" />
          {t("adm.ed.back")}
        </button>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">{svc ? pick(svc.name, lang) : t("adm.ed.newTitle")}</h1>
          {svc && <StatusPill svc={svc} />}
          {svc && <ActiveToggle svc={svc} onChanged={setSvc} />}
        </div>
        {svc && (
          <p className="mt-1 text-xs text-slate-500">
            {svc.updatedAt ? t("adm.ed.lastUpdated", { who: svc.updatedBy, date: fmtStamp(svc.updatedAt, lang) }) : t("adm.ed.starter")}
          </p>
        )}
      </div>

      <ErrorBanner text={error} />
      {(isNew || svc) && (
        <DetailsForm
          key={svc?.id ?? "new"}
          svc={svc}
          depts={depts}
          onSaved={(s, created) => {
            if (created) {
              toast(t("adm.toast.created"), "success");
              navigate(base + "/service?id=" + s.id);
            } else setSvc(s);
          }}
        />
      )}
      {svc && <DocsEditor key={svc.id + ":" + svc.docVersion} svc={svc} onPublished={setSvc} onReload={load} />}
      {svc && session.user.role === "admin" && <DangerZone svc={svc} />}
    </div>
  );
}

function ActiveToggle({ svc, onChanged }: { svc: Service; onChanged: (s: Service) => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail } = useAdmin();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const run = async (active: boolean) => {
    setBusy(true);
    try {
      const s = await setServiceActive(svc.id, active);
      toast(t(active ? "adm.toast.activated" : "adm.toast.deactivated", { name: pick(s.name, lang) }), "success");
      setConfirm(false);
      onChanged(s);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  if (!svc.active)
    return (
      <Button variant="secondary" className="!px-3 !py-1.5" loading={busy} onClick={() => run(true)}>
        {t("adm.activate")}
      </Button>
    );
  if (!confirm)
    return (
      <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setConfirm(true)}>
        {t("adm.deactivate")}
      </Button>
    );
  return (
    <span className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" role="alertdialog">
      {t("adm.confirmDeactivateShort")}
      <Button variant="ghost" className="!px-2 !py-1" onClick={() => setConfirm(false)}>
        {t("adm.cancel")}
      </Button>
      <Button className="!bg-red-600 !px-2 !py-1 hover:!bg-red-700" loading={busy} onClick={() => run(false)}>
        {t("adm.yesDeactivate")}
      </Button>
    </span>
  );
}

// ---------------------------------------------------------------- details

type Form = { prefix: string; name: L; description: L; fee: string; processingDays: string; avgMinutes: string; gold: boolean };

function DetailsForm({ svc, depts, onSaved }: { svc: Service | null; depts: L[]; onSaved: (s: Service, created: boolean) => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail, session } = useAdmin();
  const banks = useBanks();
  const chooseBank = !svc && session.user.role === "superadmin";
  const [bankId, setBankId] = useState(useRoute().query.get("bank") ?? "");
  const [f, setF] = useState<Form>(() => ({
    prefix: svc?.prefix ?? "",
    name: svc?.name ?? EMPTY_L,
    description: svc?.description ?? EMPTY_L,
    fee: svc ? String(svc.fee) : "0",
    processingDays: svc ? String(svc.processingDays) : "7",
    avgMinutes: svc ? String(svc.avgMinutes) : "10",
    gold: !!svc?.gold,
  }));
  const [dept, setDept] = useState<string>(svc?.department.en ?? depts[0]?.en ?? "__new");
  const [newDept, setNewDept] = useState<L>(EMPTY_L);
  const [fieldErr, setFieldErr] = useState<{ field: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const errFor = (field: string) => (fieldErr?.field === field ? fieldErr.text : undefined);

  // "Save" only lights up when the form differs from what is saved.
  const trimL = (x: L) => JSON.stringify([x.en.trim(), x.hi.trim(), x.kn.trim()]);
  const dirty =
    !svc ||
    f.prefix !== svc.prefix ||
    trimL(f.name) !== trimL(svc.name) ||
    trimL(f.description) !== trimL(svc.description) ||
    f.fee !== String(svc.fee) ||
    f.processingDays !== String(svc.processingDays) ||
    f.avgMinutes !== String(svc.avgMinutes) ||
    f.gold !== !!svc.gold ||
    dept !== svc.department.en;
  useEffect(() => {
    if (dirty) setSavedAt(0); // an edit after saving hides the "Saved at" note
  }, [dirty]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!dirty) return;
    setError("");
    setFieldErr(null);
    const department = dept === "__new" ? newDept : depts.find((d) => d.en === dept) ?? EMPTY_L;
    const input: ServiceInput = {
      prefix: f.prefix,
      name: f.name,
      department,
      description: f.description,
      fee: f.fee === "" ? NaN : Number(f.fee),
      processingDays: f.processingDays === "" ? NaN : Number(f.processingDays),
      avgMinutes: f.avgMinutes === "" ? NaN : Number(f.avgMinutes),
      gold: f.gold,
    };
    setBusy(true);
    try {
      if (!svc) onSaved(await createService(input, chooseBank ? bankId : undefined), true);
      else {
        const s = await updateServiceDetails(svc.id, input);
        toast(t("adm.toast.saved"), "success");
        setSavedAt(Date.now());
        onSaved(s, false);
      }
    } catch (err) {
      // Validation lives in the data layer; show its message next to the field it names.
      if (err instanceof ApiError && typeof err.vars?.field === "string") setFieldErr({ field: err.vars.field, text: t(err.key, err.vars) });
      else fail(err, setError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t("adm.ed.details")} sub={t("adm.ed.detailsSub")}>
      <form onSubmit={submit} className="space-y-5" noValidate>
        <ErrorBanner text={error} />
        {chooseBank && (
          <div>
            <label htmlFor="f-bank" className="mb-1.5 block text-sm font-semibold">
              {t("bank.bank")}
            </label>
            <select id="f-bank" value={bankId} onChange={(e) => setBankId(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-700 dark:bg-slate-900">
              <option value="">{t("bank.choose")}</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {pick(b.name, lang)}
                </option>
              ))}
            </select>
            {errFor("bank") && <p className="mt-1 text-sm text-red-600">{errFor("bank")}</p>}
          </div>
        )}
        <LInput label={t("adm.f.name")} value={f.name} onChange={(v) => set("name", v)} error={errFor("name")} testId="f-name" />

        <div>
          <label htmlFor="f-dept" className="mb-1.5 block text-sm font-semibold">
            {t("adm.f.department")}
          </label>
          <select
            id="f-dept"
            value={dept}
            onChange={(e) => setDept(e.target.value)}
            className={`${inputCls} max-w-md ${errFor("department") ? "border-red-400" : "border-slate-200 dark:border-slate-700"}`}
          >
            {depts.map((d) => (
              <option key={d.en} value={d.en}>
                {pick(d, lang)}
              </option>
            ))}
            <option value="__new">{t("adm.f.newDept")}</option>
          </select>
          {dept === "__new" && (
            <div className="mt-3">
              <LInput label={t("adm.f.newDept").replace("…", "")} value={newDept} onChange={setNewDept} testId="f-newdept" />
            </div>
          )}
          {errFor("department") && <p className="mt-1 text-xs text-red-500">{errFor("department")}</p>}
        </div>

        <LInput label={t("adm.f.description")} value={f.description} onChange={(v) => set("description", v)} error={errFor("description")} multiline testId="f-desc" />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="f-prefix" className="mb-1.5 block text-sm font-semibold">
              {t("adm.f.prefix")}
            </label>
            <input
              id="f-prefix"
              value={f.prefix}
              maxLength={2}
              onChange={(e) => set("prefix", e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
              className={`${inputCls} font-mono uppercase ${errFor("prefix") ? "border-red-400" : "border-slate-200 dark:border-slate-700"}`}
            />
            {errFor("prefix") ? (
              <p className="mt-1 text-xs text-red-500">{errFor("prefix")}</p>
            ) : (
              <p className="mt-1 text-xs text-slate-500">{t("adm.f.prefixHint", { p: f.prefix || "R" })}</p>
            )}
          </div>
          <NumInput id="f-fee" label={t("adm.f.fee")} hint={t("adm.f.feeHint")} value={f.fee} onChange={(v) => set("fee", v)} error={errFor("fee")} />
          <NumInput id="f-days" label={t("adm.f.days")} value={f.processingDays} onChange={(v) => set("processingDays", v)} error={errFor("processingDays")} />
          <NumInput id="f-min" label={t("adm.f.minutes")} hint={t("adm.f.minutesHint")} value={f.avgMinutes} onChange={(v) => set("avgMinutes", v)} error={errFor("avgMinutes")} />
        </div>
        <label className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={f.gold} onChange={(e) => set("gold", e.target.checked)} data-testid="f-gold" />
          <span>
            <span className="font-semibold">{t("gold.svcFlag")}</span>
            <span className="block text-xs text-slate-600 dark:text-slate-300">{t("gold.svcFlagHint")}</span>
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={busy} disabled={!dirty}>
            {svc ? t("adm.ed.save") : t("adm.ed.create")}
          </Button>
          {svc && !dirty && (
            <span className="text-sm text-slate-500" data-testid="details-state">
              {savedAt ? (
                <span className="font-medium text-emerald-700 dark:text-emerald-400">{t("adm.ed.savedAt", { time: fmtStamp(savedAt, lang) })}</span>
              ) : (
                t("adm.ed.noChanges")
              )}
            </span>
          )}
        </div>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- documents

interface EDoc {
  id: string;
  name: L;
  instructions: L;
  mandatory: boolean;
  types: FileKind[];
  maxMb: number;
  groupId: string; // "" = stands alone
  aiKind: AiKind | ""; // "" = no on-device check
  aiMode: AiMode;
  checkName: boolean;
}
interface EGroup {
  id: string;
  label: L;
  mandatory: boolean;
}

function fromService(docs: RequiredDoc[]): { items: EDoc[]; groups: EGroup[] } {
  const groups: EGroup[] = [];
  for (const d of docs)
    if (d.group && !groups.some((g) => g.id === d.group!.id)) groups.push({ id: d.group.id, label: d.group.label, mandatory: d.mandatory });
  return {
    items: docs.map((d) => ({
      id: d.id,
      name: d.name,
      instructions: d.instructions,
      mandatory: d.mandatory,
      types: d.types,
      maxMb: d.maxMb,
      groupId: d.group?.id ?? "",
      aiKind: d.ai?.kind ?? "",
      aiMode: d.ai?.mode ?? "strict",
      checkName: d.ai?.checkName !== false,
    })),
    groups,
  };
}

function toDocs(items: EDoc[], groups: EGroup[]): RequiredDoc[] {
  return items.map((d) => {
    const g = groups.find((x) => x.id === d.groupId);
    const doc: RequiredDoc = {
      id: d.id,
      name: d.name,
      instructions: d.instructions,
      mandatory: g ? g.mandatory : d.mandatory,
      types: (["pdf", "jpg", "png"] as FileKind[]).filter((k) => d.types.includes(k)),
      maxMb: d.maxMb,
    };
    if (g) doc.group = { id: g.id, label: g.label };
    if (d.aiKind) doc.ai = { kind: d.aiKind, mode: d.aiMode, ...(d.checkName ? {} : { checkName: false }) };
    return doc;
  });
}

/** Comparable form, so "unpublished changes" is only shown when something really differs. */
const norm = (docs: RequiredDoc[]) =>
  JSON.stringify(
    docs.map((d) => ({
      ...d,
      name: { en: d.name.en.trim(), hi: d.name.hi.trim(), kn: d.name.kn.trim() },
      instructions: { en: d.instructions.en.trim(), hi: d.instructions.hi.trim(), kn: d.instructions.kn.trim() },
      group: d.group ? { id: d.group.id, label: { en: d.group.label.en.trim(), hi: d.group.label.hi.trim(), kn: d.group.label.kn.trim() } } : undefined,
    })),
  );

function DocsEditor({ svc, onPublished, onReload }: { svc: Service; onPublished: (s: Service) => void; onReload: () => void }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail } = useAdmin();
  const start = useMemo(() => fromService(svc.documents), [svc]);
  const [items, setItems] = useState<EDoc[]>(start.items);
  const [groups, setGroups] = useState<EGroup[]>(start.groups);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [common, setCommon] = useState("");

  const docs = useMemo(() => toDocs(items, groups), [items, groups]);
  const dirty = norm(docs) !== norm(svc.documents);
  const canPublish = dirty || svc.docVersion === 0; // a first publish may be an empty list

  // Warn before closing the tab with unpublished work.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const patch = (i: number, p: Partial<EDoc>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, by: number) =>
    setItems((xs) => {
      const j = i + by;
      if (j < 0 || j >= xs.length) return xs;
      const c = [...xs];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
  const addBlank = () =>
    setItems((xs) => [...xs, { id: rid("d"), name: EMPTY_L, instructions: EMPTY_L, mandatory: true, types: ["pdf", "jpg", "png"], maxMb: 5, groupId: "", aiKind: "", aiMode: "advisory", checkName: true }]);
  const addCommon = (en: string) => {
    const c = COMMON_DOCS.find((d) => d.name.en === en);
    if (!c) return;
    setItems((xs) => [...xs, { id: rid("d"), name: { ...c.name }, instructions: { ...c.instructions }, mandatory: true, types: [...c.types], maxMb: c.maxMb, groupId: "", aiKind: c.ai?.kind ?? "", aiMode: c.ai?.mode ?? "advisory", checkName: c.ai?.checkName !== false }]);
    setCommon("");
  };
  const removeGroup = (gid: string) => {
    setGroups((gs) => gs.filter((g) => g.id !== gid));
    setItems((xs) => xs.map((x) => (x.groupId === gid ? { ...x, groupId: "" } : x)));
  };

  const publish = async () => {
    setError("");
    setBusy(true);
    try {
      const s = await updateServiceDocuments(svc.id, docs, svc.docVersion);
      toast(t("adm.docs.published", { v: fmtNum(s.docVersion, lang) }), "success");
      onPublished(s);
    } catch (e) {
      fail(e, setError);
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    setError("");
    onReload(); // fetch the latest published list (it may be newer than ours)
    setItems(start.items);
    setGroups(start.groups);
  };

  const groupName = (g: EGroup, i: number) => pick(g.label, lang) || t("adm.groups.n", { n: fmtNum(i + 1, lang) });

  const bar = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-slate-500" data-testid="docs-version">
        {svc.docVersion ? t("adm.docs.version", { v: fmtNum(svc.docVersion, lang) }) : t("adm.docs.unpublished")}
      </span>
      {dirty && (
        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
          {t("adm.docs.unsaved")}
        </span>
      )}
      {dirty && (
        <Button variant="ghost" className="!px-3 !py-1.5" onClick={discard}>
          {t("adm.docs.discard")}
        </Button>
      )}
      <Button className="!px-4 !py-2" loading={busy} disabled={!canPublish} onClick={publish}>
        <UploadCloud className="h-4 w-4" />
        {t("adm.docs.publish")}
      </Button>
    </div>
  );

  return (
    <Section title={t("adm.docs.title")} sub={t("adm.docs.sub")} right={bar}>
      <ErrorBanner text={error} />
      <p className="mb-4 mt-2 text-xs text-slate-500">{t("adm.docs.note")}</p>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-4">
          {items.length === 0 && (
            <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500 dark:border-slate-700">{t("adm.docs.empty")}</p>
          )}
          {items.map((d, i) => {
            const g = groups.find((x) => x.id === d.groupId);
            return (
              <div key={d.id} data-testid="doc-editor" className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">{t("adm.docs.n", { n: fmtNum(i + 1, lang) })}</span>
                  <div className="flex gap-1">
                    <IconBtn label={t("adm.docs.up")} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn label={t("adm.docs.down")} disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn label={t("adm.docs.remove")} danger onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>
                      <Trash2 className="h-4 w-4" />
                    </IconBtn>
                  </div>
                </div>
                <div className="space-y-4">
                  <LInput label={t("adm.docs.name")} value={d.name} onChange={(v) => patch(i, { name: v })} testId="doc-name" />
                  <LInput label={t("adm.docs.instructions")} value={d.instructions} onChange={(v) => patch(i, { instructions: v })} multiline />
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <span className="mb-1.5 block text-sm font-semibold">{t("adm.docs.types")}</span>
                      <div className="flex flex-wrap gap-3">
                        {(["pdf", "jpg", "png"] as FileKind[]).map((k) => (
                          <label key={k} className="flex items-center gap-1.5 text-sm">
                            <input
                              type="checkbox"
                              checked={d.types.includes(k)}
                              onChange={(e) => patch(i, { types: e.target.checked ? [...d.types, k] : d.types.filter((x) => x !== k) })}
                            />
                            {k.toUpperCase()}
                          </label>
                        ))}
                      </div>
                    </div>
                    <label className="block">
                      <span className="mb-1.5 block text-sm font-semibold">{t("adm.docs.maxMb")}</span>
                      <select
                        value={d.maxMb}
                        onChange={(e) => patch(i, { maxMb: Number(e.target.value) })}
                        className={`${inputCls} border-slate-200 dark:border-slate-700`}
                      >
                        {[1, 2, 5, 10, 20].map((n) => (
                          <option key={n} value={n}>
                            {t("adm.docs.mb", { n: fmtNum(n, lang) })}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div>
                      {g ? (
                        <p className="pt-7 text-xs text-slate-500">{t("adm.docs.groupRule")}</p>
                      ) : (
                        <label className="flex items-center gap-2 pt-7 text-sm font-semibold">
                          <input type="checkbox" checked={d.mandatory} onChange={(e) => patch(i, { mandatory: e.target.checked })} />
                          {t("adm.docs.mandatory")}
                        </label>
                      )}
                    </div>
                  </div>
                  <label className="block max-w-md">
                    <span className="mb-1.5 block text-sm font-semibold">{t("adm.docs.group")}</span>
                    <select
                      value={d.groupId}
                      onChange={(e) => patch(i, { groupId: e.target.value })}
                      className={`${inputCls} border-slate-200 dark:border-slate-700`}
                      data-testid="doc-group-select"
                    >
                      <option value="">{t("adm.docs.noGroup")}</option>
                      {groups.map((gr, gi) => (
                        <option key={gr.id} value={gr.id}>
                          {groupName(gr, gi)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid gap-4 rounded-lg bg-violet-50 p-3 sm:grid-cols-3 dark:bg-violet-950/30" data-testid="doc-ai">
                    <label className="block">
                      <span className="mb-1.5 block text-sm font-semibold">{t("ai.ed.kind")}</span>
                      <select
                        value={d.aiKind}
                        onChange={(e) => patch(i, { aiKind: e.target.value as AiKind | "" })}
                        className={`${inputCls} border-slate-200 dark:border-slate-700`}
                        data-testid="doc-ai-kind"
                      >
                        <option value="">{t("ai.ed.none")}</option>
                        {AI_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {t("ai.k." + k)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {d.aiKind && (
                      <label className="block">
                        <span className="mb-1.5 block text-sm font-semibold">{t("ai.ed.mode")}</span>
                        <select
                          value={d.aiMode}
                          onChange={(e) => patch(i, { aiMode: e.target.value as AiMode })}
                          className={`${inputCls} border-slate-200 dark:border-slate-700`}
                          data-testid="doc-ai-mode"
                        >
                          <option value="strict">{t("ai.ed.strict")}</option>
                          <option value="advisory">{t("ai.ed.advisory")}</option>
                        </select>
                      </label>
                    )}
                    {d.aiKind && d.aiKind !== "photo" && (
                      <label className="flex items-center gap-2 pt-7 text-sm font-semibold">
                        <input type="checkbox" checked={d.checkName} onChange={(e) => patch(i, { checkName: e.target.checked })} />
                        {t("ai.ed.checkName")}
                      </label>
                    )}
                    <p className="text-xs text-slate-600 sm:col-span-3 dark:text-slate-300">{t("ai.ed.help")}</p>
                  </div>
                </div>
              </div>
            );
          })}

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={addBlank}>
              <FilePlus2 className="h-4 w-4" />
              {t("adm.docs.add")}
            </Button>
            <label className="flex items-center gap-2">
              <span className="sr-only">{t("adm.docs.addCommon")}</span>
              <select
                value={common}
                onChange={(e) => addCommon(e.target.value)}
                aria-label={t("adm.docs.addCommon")}
                data-testid="add-common"
                className={`${inputCls} border-slate-200 dark:border-slate-700`}
              >
                <option value="">{t("adm.docs.chooseCommon")}</option>
                {COMMON_DOCS.map((c) => (
                  <option key={c.name.en} value={c.name.en}>
                    {pick(c.name, lang)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800/50">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 font-bold">
                  <Layers className="h-4 w-4" />
                  {t("adm.groups.title")}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">{t("adm.groups.sub")}</p>
              </div>
              <Button
                variant="secondary"
                className="!px-3 !py-1.5"
                onClick={() => setGroups((gs) => [...gs, { id: rid("g"), label: EMPTY_L, mandatory: true }])}
              >
                <Plus className="h-4 w-4" />
                {t("adm.groups.add")}
              </Button>
            </div>
            {groups.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">{t("adm.groups.empty")}</p>
            ) : (
              <div className="mt-3 space-y-3">
                {groups.map((g, gi) => (
                  <div key={g.id} data-testid="group-editor" className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                    <LInput
                      label={t("adm.groups.n", { n: fmtNum(gi + 1, lang) }) + " – " + t("adm.groups.label")}
                      value={g.label}
                      onChange={(v) => setGroups((gs) => gs.map((x) => (x.id === g.id ? { ...x, label: v } : x)))}
                      testId="group-label"
                    />
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <label className="flex items-center gap-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={g.mandatory}
                          onChange={(e) => setGroups((gs) => gs.map((x) => (x.id === g.id ? { ...x, mandatory: e.target.checked } : x)))}
                        />
                        {t("adm.groups.mandatory")}
                      </label>
                      <span className="text-xs text-slate-500">
                        {t("adm.groups.members", { n: fmtNum(items.filter((x) => x.groupId === g.id).length, lang) })}
                      </span>
                      <Button variant="ghost" className="!px-2 !py-1 text-red-600" onClick={() => removeGroup(g.id)}>
                        {t("adm.groups.remove")}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end">{bar}</div>
        </div>

        <aside className="lg:sticky lg:top-28 lg:self-start">
          <div className="rounded-xl border border-brand-500/30 bg-brand-50/40 p-4 dark:bg-brand-700/10" data-testid="docs-preview">
            <h3 className="font-bold">{t("adm.preview")}</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">{t("adm.previewSub")}</p>
            <div className="mt-2 rounded-lg bg-white px-3 dark:bg-slate-900">
              <DocChecklist docs={docs.filter((d) => d.name.en.trim() || d.name.hi.trim() || d.name.kn.trim())} />
            </div>
          </div>
        </aside>
      </div>
    </Section>
  );
}

function IconBtn({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800 ${danger ? "text-red-600" : "text-slate-600 dark:text-slate-300"}`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- delete

function DangerZone({ svc }: { svc: Service }) {
  const { t, lang } = useT();
  const { toast } = useApp();
  const { fail, base } = useAdmin();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async () => {
    setBusy(true);
    setError("");
    try {
      await deleteService(svc.id);
      toast(t("adm.toast.deleted", { name: pick(svc.name, lang) }), "success");
      navigate(base + "/services");
    } catch (e) {
      setConfirm(false);
      fail(e, setError);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rounded-2xl border border-red-200 bg-white p-5 dark:border-red-900/60 dark:bg-slate-900 sm:p-6">
      <h2 className="text-lg font-bold text-red-700 dark:text-red-400">{t("adm.danger")}</h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">{t("adm.dangerSub")}</p>
      <div className="mt-3 space-y-3">
        <ErrorBanner text={error} />
        {!confirm ? (
          <Button variant="secondary" className="!text-red-600" onClick={() => setConfirm(true)}>
            <Trash2 className="h-4 w-4" />
            {t("adm.danger")}
          </Button>
        ) : (
          <div className="rounded-xl bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-200" role="alertdialog">
            <p>{t("adm.deleteConfirm", { name: pick(svc.name, lang) })}</p>
            <div className="mt-2 flex gap-2">
              <Button variant="ghost" onClick={() => setConfirm(false)}>
                {t("adm.cancel")}
              </Button>
              <Button className="!bg-red-600 hover:!bg-red-700" loading={busy} onClick={run}>
                {t("adm.yesDelete")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
