import { Users } from "lucide-react";
import { useT } from "../lib/i18n";
import { RELATIONS, type ForPerson, type Relation } from "../lib/types";

/** Stage 18: "This token is for someone else" (an elderly parent, say). Empty name = for me. */
export interface ForPersonDraft {
  on: boolean;
  name: string;
  relation: Relation;
  phone: string;
}
export const emptyForPerson: ForPersonDraft = { on: false, name: "", relation: "parent", phone: "" };
export const toForPerson = (d: ForPersonDraft): ForPerson | undefined =>
  d.on ? { name: d.name.trim(), relation: d.relation, ...(d.phone.trim() ? { phone: d.phone.trim() } : {}) } : undefined;

export function ForPersonFields({ value, onChange }: { value: ForPersonDraft; onChange: (v: ForPersonDraft) => void }) {
  const { t } = useT();
  const field = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900";
  return (
    <div className="mt-5 rounded-2xl border border-rule bg-[#f5f6f8] p-4 dark:border-slate-700 dark:bg-slate-800/60" data-testid="for-person">
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} className="mt-1 h-5 w-5 accent-brand-500" data-testid="for-person-on" />
        <span>
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Users className="h-4 w-4" />
            {t("fam.toggle")}
          </span>
          <span className="block text-sm text-slate-600 dark:text-slate-300">{t("fam.toggleSub")}</span>
        </span>
      </label>
      {value.on && (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="text-sm">
            <span className="mb-1 block font-semibold">{t("fam.name")}</span>
            <input value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} maxLength={60} className={field} data-testid="for-person-name" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-semibold">{t("fam.relation")}</span>
            <select value={value.relation} onChange={(e) => onChange({ ...value, relation: e.target.value as Relation })} className={field} data-testid="for-person-relation">
              {RELATIONS.map((r) => (
                <option key={r} value={r}>
                  {t("fam.rel." + r)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-semibold">{t("fam.phone")}</span>
            <input value={value.phone} onChange={(e) => onChange({ ...value, phone: e.target.value })} inputMode="numeric" maxLength={12} className={field} data-testid="for-person-phone" />
          </label>
        </div>
      )}
    </div>
  );
}
