// Rules shared by the data layer and the screens, so both always agree.
import type { ApplicantForm, L, RequiredDoc, UploadedFile } from "./types";

export type Block =
  | { kind: "single"; doc: RequiredDoc }
  | { kind: "group"; id: string; label: L; mandatory: boolean; docs: RequiredDoc[] };

/** Keep the admin's order; collect "any one of" documents into one block. */
export function toBlocks(docs: RequiredDoc[]): Block[] {
  const out: Block[] = [];
  for (const d of docs) {
    if (!d.group) {
      out.push({ kind: "single", doc: d });
      continue;
    }
    const g = out.find((b) => b.kind === "group" && b.id === d.group!.id);
    if (g && g.kind === "group") g.docs.push(d);
    else out.push({ kind: "group", id: d.group.id, label: d.group.label, mandatory: d.mandatory, docs: [d] });
  }
  return out;
}

/** A group is ONE requirement: any one document from it satisfies it. */
export function uploadProgress(docs: RequiredDoc[], files: Record<string, UploadedFile>) {
  let mandatory = 0, mandatoryDone = 0, optional = 0, optionalDone = 0;
  const missing: Block[] = [];
  for (const b of toBlocks(docs)) {
    const isM = b.kind === "single" ? b.doc.mandatory : b.mandatory;
    const done = b.kind === "single" ? !!files[b.doc.id] : b.docs.some((d) => files[d.id]);
    if (isM) {
      mandatory++;
      if (done) mandatoryDone++;
      else missing.push(b);
    } else {
      optional++;
      if (done) optionalDone++;
    }
  }
  return { mandatory, mandatoryDone, optional, optionalDone, missing, ready: mandatoryDone === mandatory };
}

export const EMPTY_FORM: ApplicantForm = {
  fullName: "",
  guardianName: "",
  dob: "",
  gender: "",
  address: "",
  district: "",
  pincode: "",
  purpose: "",
};

export type FormField = keyof ApplicantForm;

/** Returns {field: errorKey} for every problem. Empty object = valid. */
export function checkApplicantForm(f: ApplicantForm, today = new Date()): Partial<Record<FormField, string>> {
  const e: Partial<Record<FormField, string>> = {};
  const nameOk = (v: string) => /^[\p{L}\p{M} .'-]{3,80}$/u.test(v.trim());
  if (!nameOk(f.fullName)) e.fullName = "err.app_name";
  if (!nameOk(f.guardianName)) e.guardianName = "err.app_guardian";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f.dob);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  const real = d && d.getFullYear() === Number(m![1]) && d.getMonth() === Number(m![2]) - 1 && d.getDate() === Number(m![3]);
  const age = d ? (today.getTime() - d.getTime()) / (365.25 * 24 * 3600 * 1000) : -1;
  if (!real || age < 0 || age > 120) e.dob = "err.app_dob";
  if (!["male", "female", "other"].includes(f.gender)) e.gender = "err.app_gender";
  if (f.address.trim().length < 10 || f.address.trim().length > 200) e.address = "err.app_address";
  if (f.district.trim().length < 2 || f.district.trim().length > 60) e.district = "err.app_district";
  if (!/^[1-9]\d{5}$/.test(f.pincode.trim())) e.pincode = "err.app_pincode";
  if (f.purpose.trim().length < 5 || f.purpose.trim().length > 200) e.purpose = "err.app_purpose";
  return e;
}

/** File kind from the file name, or null if it is not PDF/JPG/PNG. */
export function kindFromName(name: string): "pdf" | "jpg" | "png" | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "jpg" || ext === "jpeg") return "jpg";
  if (ext === "png") return "png";
  return null;
}

/** What the file picker should offer for a document. */
export function acceptFor(doc: RequiredDoc): string {
  const parts: string[] = [];
  if (doc.types.includes("pdf")) parts.push(".pdf", "application/pdf");
  if (doc.types.includes("jpg")) parts.push(".jpg", ".jpeg", "image/jpeg");
  if (doc.types.includes("png")) parts.push(".png", "image/png");
  return parts.join(",");
}
