/**
 * Q-Tech data layer for the REAL backend (Supabase). Same functions, same results and same errors as
 * api.mock.ts, so no screen changes. Every call goes to ONE database function, public.qt_api, which
 * checks the session and the role and runs the rule (see supabase/*.sql). Nothing is decided here:
 * this file only carries the request and keeps the session tokens.
 *
 * Sessions: customer token in localStorage; admin console token in localStorage; staff console token
 * in sessionStorage (one per tab, like the offline version). Only the token is kept; the server knows who it is.
 */
import { DEFAULT_HOURS } from "./api.mock";
import type { BankRow } from "./api.mock";
import { kindFromName } from "./requirements";
import {
  ApiError,
  type AdminServiceRow,
  type AiResult,
  type ApplicantForm,
  type Application,
  type AuditEntry,
  type AuditCheck,
  type Consent,
  type DocView,
  type Board,
  type CounterPause,
  type PriorityKind,
  type Bank,
  type Branch,
  type DemoMessage,
  type ExportKind,
  type FeatureKey,
  type GoldItem,
  type L,
  type LoginChallenge,
  type OtpPurpose,
  type OtpSent,
  type QueueEntry,
  type Report,
  type RequiredDoc,
  type Service,
  type ServiceInput,
  type WalkInSlip,
  type ForPerson,
  type FeedbackItem,
  type PendingFeedback,
  type BranchInsights,
  type BestTimes,
  type BranchWait,
  type NoShowData,
  type Session,
  type SlotInfo,
  type StaffAccount,
  type StaffApplication,
  type StaffOverview,
  type StaffRole,
  type StaffSession,
  type Token,
  type TrackInfo,
  type User,
} from "./types";

export { DEFAULT_HOURS };
export type { BankRow };

// ---------------------------------------------------------------- transport
/** Sends one call to public.qt_api and returns its JSON. Tests swap this for a direct database call. */
export type Transport = (method: string, token: string | null, args: unknown, client: string) => Promise<unknown>;

type Env = { VITE_SUPABASE_URL?: string; VITE_SUPABASE_KEY?: string; VITE_SUPABASE_ANON_KEY?: string };
const env: Env = ((import.meta as unknown as { env?: Env }).env ?? {}) as Env;
/** The project's public key: the new "publishable" key (sb_publishable_...) or, on older projects, the legacy anon key. */
const publicKey = () => env.VITE_SUPABASE_KEY || env.VITE_SUPABASE_ANON_KEY || "";
const testTransport = (): Transport | undefined => (globalThis as { __qtTransport?: Transport }).__qtTransport;

/** True when the app was built with Supabase settings (or a test supplied a database). */
export function isConfigured(): boolean {
  return !!testTransport() || (!!env.VITE_SUPABASE_URL && !!publicKey());
}

const httpTransport: Transport = async (method, token, args, client) => {
  const url = env.VITE_SUPABASE_URL!.replace(/\/+$/, "") + "/rest/v1/rpc/qt_api";
  const key = publicKey();
  // A publishable key goes in the apikey header only (it is not a JWT); a legacy anon key (a JWT) also as Bearer.
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: key };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ method, token, args, client }),
    });
  } catch {
    throw new ApiError(503, "err.network");
  }
  if (!res.ok) throw new ApiError(res.status >= 500 ? 503 : res.status, "err.server");
  return res.json();
};

// ---------------------------------------------------------------- local state (tokens only)
const K = {
  session: "qtech.r.session",
  admin: "qtech.r.adminSession",
  staff: "qtech.r.staffSession",
  client: "qtech.r.client",
};
type Realm = "admin" | "staff";
let consoleRealm: Realm = "admin";
const IDLE_MS = 30 * 60 * 1000;

const storeFor = (r: Realm | "customer"): Storage =>
  r === "staff" && typeof sessionStorage !== "undefined" ? sessionStorage : localStorage;
function readJson<T>(s: Storage, k: string): T | null {
  try {
    const raw = s.getItem(k);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
const consoleKey = (r: Realm) => (r === "admin" ? K.admin : K.staff);
const readConsole = (r: Realm) => readJson<StaffSession>(storeFor(r), consoleKey(r));
const dropConsole = (r: Realm) => storeFor(r).removeItem(consoleKey(r));
const dropCustomer = () => localStorage.removeItem(K.session);

/** A random id for this browser, so the demo inbox shows only the codes this browser asked for. */
function clientId(): string {
  let id = localStorage.getItem(K.client);
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
    localStorage.setItem(K.client, id);
  }
  return id;
}

type Who = "public" | "customer" | "console" | Realm;

async function call<T>(method: string, args: Record<string, unknown> = {}, who: Who = "public"): Promise<T> {
  const realm: Realm | null = who === "console" ? consoleRealm : who === "admin" || who === "staff" ? who : null;
  let token: string | null = null;
  if (who === "customer") token = getSession()?.token ?? null;
  if (realm) token = readConsole(realm)?.token ?? null;
  const send = testTransport() ?? httpTransport;
  let out: unknown;
  try {
    out = await send(method, token, args, clientId());
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(503, "err.network");
  }
  if (out && typeof out === "object" && "__err" in (out as object)) {
    const e = (out as { __err: { code: number; key: string; vars?: Record<string, string | number> } }).__err;
    // The server ended the session: forget it here too, so the screen shows the sign-in page.
    if (e.code === 401 && token) {
      if (realm) dropConsole(realm);
      else if (who === "customer") dropCustomer();
    }
    throw new ApiError(e.code, e.key, e.vars && Object.keys(e.vars).length ? e.vars : undefined);
  }
  // Each office call extends the 30-minute idle timer on the server; keep the local copy in step.
  if (realm && token) {
    const s = readConsole(realm);
    if (s && s.token === token) storeFor(realm).setItem(consoleKey(realm), JSON.stringify({ ...s, expiresAt: Date.now() + IDLE_MS }));
  }
  return out as T;
}

// ---------------------------------------------------------------- customer account
export function getSession(): Session | null {
  return readJson<Session>(localStorage, K.session);
}
const keepSession = (s: Session) => {
  localStorage.setItem(K.session, JSON.stringify(s));
  return s;
};

export const register = (input: { name: string; email: string; phone: string; password: string }) => call<OtpSent>("register", input);
export const resendOtp = (email: string, purpose: OtpPurpose) => call<OtpSent>("resend_otp", { email, purpose });
export const verifyRegisterOtp = async (email: string, code: string) => keepSession(await call<Session>("verify_register_otp", { email, code }));
export const login = async (email: string, password: string) => keepSession(await call<Session>("login", { email, password }));
export async function logout(): Promise<void> {
  try {
    await call("logout", {}, "customer");
  } catch {
    /* signing out locally is enough if the server cannot be reached */
  }
  dropCustomer();
}
export const requestPasswordReset = (email: string) => call<OtpSent>("request_password_reset", { email });
export const resetPassword = async (email: string, code: string, newPassword: string) => {
  await call("reset_password", { email, code, newPassword });
};
export const getProfile = () => call<User>("get_profile", {}, "customer");
export async function updateProfile(input: { name: string; phone: string }): Promise<User> {
  const u = await call<User>("update_profile", input, "customer");
  const s = getSession();
  if (s) keepSession({ ...s, user: u });
  return u;
}

// ---------------------------------------------------------------- banks, services, booking
export const listBanks = () => call<Bank[]>("list_banks");
export const listBranches = (bankId: string) => call<Branch[]>("list_branches", { bankId });
export const listServices = (filter: { q?: string; department?: string; bankId?: string } = {}) => call<Service[]>("list_services", filter);
export const getService = (id: string) => call<Service>("get_service", { id });
export const getBookableDates = (branchId?: string) => call<string[]>("get_bookable_dates", { branchId: branchId ?? "" }, "customer");
export const getAvailableSlots = (serviceId: string, date: string, branchId: string) =>
  call<SlotInfo[]>("get_available_slots", { serviceId, date, branchId }, "customer");
export const bookSlot = (input: { serviceId: string; branchId: string; date: string; time: string; priority?: PriorityKind; forPerson?: ForPerson }) => call<Token>("book_slot", input, "customer");
export const rescheduleBooking = (input: { date: string; time: string; branchId?: string }) => call<Token>("reschedule_booking", input, "customer");
// Stage 20
export const getBranchWaits = (serviceId: string) => call<BranchWait[]>("get_branch_waits", { serviceId });
// Stage 21
export const getNoShowData = () => call<NoShowData>("get_noshow_data", {}, "staff");
export const remindBookings = (ids: string[]) => call<number>("remind_bookings", { ids }, "staff");
export const cancelBooking = async () => {
  await call("cancel_booking", {}, "customer");
};
export const getMyToken = () => call<Token | null>("get_my_token", {}, "customer");
export const getDemoInbox = () => call<DemoMessage[]>("get_demo_inbox", {}, "customer").catch(() => [] as DemoMessage[]);
export const clearDemoInbox = async () => {
  await call("clear_demo_inbox", {}, "customer");
};
/** The shared database is never wiped from a browser. */
export async function resetDemoData(): Promise<void> {
  throw new ApiError(403, "err.forbidden");
}

// ---------------------------------------------------------------- consoles
export function selectConsole(r: Realm) {
  consoleRealm = r;
}
function liveConsole(r: Realm): StaffSession | null {
  const s = readConsole(r);
  if (!s || s.realm !== r || s.expiresAt < Date.now()) return null;
  return s;
}
export const getAdminSession = () => liveConsole("admin");
export const getStaffSession = () => liveConsole("staff");

const consoleLogin = (r: Realm, email: string, password: string) => call<LoginChallenge>(r + "_login", { email, password });
const consoleResend = (r: Realm, email: string) => call<OtpSent>(r + "_resend_otp", { email });
async function consoleVerify(r: Realm, email: string, code: string): Promise<StaffSession> {
  const s = await call<StaffSession>(r + "_verify_otp", { email, code });
  // Keep the expiry by this device's clock (the server keeps its own).
  const local = { ...s, expiresAt: Date.now() + IDLE_MS };
  storeFor(r).setItem(consoleKey(r), JSON.stringify(local));
  return local;
}
async function consoleLogout(r: Realm): Promise<void> {
  try {
    if (readConsole(r)) await call(r + "_logout", {}, r);
  } catch {
    /* the session may already have ended */
  }
  dropConsole(r);
}
export const adminLogin = (email: string, password: string) => consoleLogin("admin", email, password);
export const adminResendOtp = (email: string) => consoleResend("admin", email);
export const adminVerifyOtp = (email: string, code: string) => consoleVerify("admin", email, code);
export const adminLogout = () => consoleLogout("admin");
export const staffLogin = (email: string, password: string) => consoleLogin("staff", email, password);
export const staffResendOtp = (email: string) => consoleResend("staff", email);
export const staffVerifyOtp = (email: string, code: string) => consoleVerify("staff", email, code);
export const staffLogout = () => consoleLogout("staff");

// ---------------------------------------------------------------- admin: services, banks, branches
const C = "console" as const;
export const adminListServices = () => call<AdminServiceRow[]>("admin_list_services", {}, C);
export const adminGetService = (id: string) => call<Service>("admin_get_service", { id }, C);
export const getDepartments = () => call<L[]>("get_departments", {}, C);
export const createService = (input: ServiceInput, bankId?: string) => call<Service>("create_service", { input, bankId: bankId ?? "" }, C);
export const updateServiceDetails = (id: string, input: ServiceInput) => call<Service>("update_service_details", { id, input }, C);
export const updateServiceDocuments = (id: string, docs: RequiredDoc[], baseVersion: number) =>
  call<Service>("update_service_documents", { id, docs, baseVersion }, C);
export const setServiceActive = (id: string, active: boolean) => call<Service>("set_service_active", { id, active }, C);
export const deleteService = async (id: string) => {
  await call("delete_service", { id }, C);
};
export const listAuditLog = (filter: { q?: string; action?: string } = {}) => call<AuditEntry[]>("list_audit_log", filter, C);
export const adminListBanks = () => call<BankRow[]>("admin_list_banks", {}, C);
export const setBankActive = (id: string, active: boolean) => call<Bank>("set_bank_active", { id, active }, C);
export const setGoldRate = (bankId: string, perGram: number) => call<Bank>("set_gold_rate", { bankId, perGram }, C);
export const setBankFeature = (bankId: string, key: FeatureKey, on: boolean) => call<Bank>("set_bank_feature", { bankId, key, on }, C);
export const updateBranchHours = (
  id: string,
  hours: { open: string; close: string; breakFrom: string; breakTo: string; slotMinutes: number; closedDays: number[] },
) => call<Branch>("update_branch_hours", { id, hours }, C);
export const addHoliday = (id: string, date: string, name: string) => call<{ branch: Branch; cancelled: number }>("add_holiday", { id, date, name }, C);
export const removeHoliday = (id: string, date: string) => call<Branch>("remove_holiday", { id, date }, C);
export const createBranch = (bankId: string, input: { name: L; address: L; city?: L }) => call<Branch>("create_branch", { bankId, input }, C);
export const setBranchActive = (id: string, active: boolean) => call<Branch>("set_branch_active", { id, active }, C);

// ---------------------------------------------------------------- applications (customer)
const U = "customer" as const;
export const startApplication = (serviceId: string, branchId: string) => call<Application>("start_application", { serviceId, branchId }, U);
export const listMyApplications = () => call<Application[]>("list_my_applications", {}, U);
export const getApplication = (id: string) => call<Application>("get_application", { id }, U);
export const saveApplicationForm = (id: string, form: ApplicantForm) => call<Application>("save_application_form", { id, form }, U);
export const saveGoldItems = (id: string, items: GoldItem[]) => call<Application>("save_gold_items", { id, items }, U);
export const getGoldRate = (bankId: string) => call<Bank["goldRate"] | null>("get_gold_rate", { bankId });

const MAX_UPLOAD = 20 * 1024 * 1024; // the largest size a bank can allow for one document

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function readFile(file: Blob, onProgress?: (pct: number) => void): Promise<ArrayBuffer> {
  if (typeof FileReader === "undefined" || !onProgress) return file.arrayBuffer();
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 60));
    r.onload = () => res(r.result as ArrayBuffer);
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(file);
  });
}

/** The server checks type, size and the file's first bytes again; this only avoids sending what can never pass. */
export async function uploadDocument(
  id: string,
  docId: string,
  file: File,
  onProgress?: (pct: number) => void,
  ai?: AiResult,
): Promise<Application> {
  if (!kindFromName(file.name) && file.size > 0) {
    // Let the server answer with the right list of allowed types.
    return call<Application>("upload_document", { id, docId, name: file.name, dataB64: "" , ai }, U);
  }
  if (file.size > MAX_UPLOAD) throw new ApiError(422, "err.file_too_big", { mb: 20 });
  const data = new Uint8Array(await readFile(file, onProgress));
  onProgress?.(70);
  const out = await call<Application>("upload_document", { id, docId, name: file.name, dataB64: toBase64(data), ai }, U);
  onProgress?.(100);
  return out;
}
export const removeDocument = (id: string, docId: string) => call<Application>("remove_document", { id, docId }, U);
export const setDocumentRotation = (id: string, docId: string, deg: number) => call<Application>("set_document_rotation", { id, docId, deg }, U);
const toBlob = (f: { mime: string; dataB64: string }) => new Blob([fromBase64(f.dataB64)], { type: f.mime });
export const getDocumentFile = async (id: string, docId: string) => toBlob(await call<{ mime: string; dataB64: string }>("get_document_file", { id, docId }, U));
export const submitApplication = (id: string, form: ApplicantForm, declared: boolean) => call<Application>("submit_application", { id, form, declared }, U);
export const withdrawApplication = (id: string) => call<Application>("withdraw_application", { id }, U);
export const discardDraft = async (id: string) => {
  await call("discard_draft", { id }, U);
};
export const trackApplication = (number: string, phone: string) => call<TrackInfo>("track_application", { number, phone });
export const resubmitApplication = (id: string) => call<Application>("resubmit_application", { id }, U);

// ---------------------------------------------------------------- staff console
export const listStaff = () => call<StaffAccount[]>("list_staff", {}, C);
export const createStaff = (input: { name: string; email: string; phone: string; role: StaffRole; password: string; bankId?: string; branchId?: string }) =>
  call<StaffAccount>("create_staff", { input }, C);
export const setStaffActive = (id: string, active: boolean) => call<StaffAccount>("set_staff_active", { id, active }, C);
export const resetStaffPassword = async (id: string, password: string) => {
  await call("reset_staff_password", { id, password }, C);
};
export const getQueue = (filter: { serviceId?: string } = {}) => call<QueueEntry[]>("get_queue", filter, "staff");
export const callNext = (opts: { counter: number; serviceId?: string }) => call<QueueEntry>("call_next", opts, "staff");
export const finishToken = (bookingId: string, outcome: "served" | "no_show") => call<QueueEntry>("finish_token", { bookingId, outcome }, "staff");
export const callToken = (bookingId: string, counter: number) => call<QueueEntry>("call_token", { bookingId, counter }, "staff");
export const skipToken = (bookingId: string) => call<QueueEntry>("skip_token", { bookingId }, "staff");
export const recallToken = (bookingId: string) => call<QueueEntry>("recall_token", { bookingId }, "staff");
export const transferToken = (bookingId: string, counter: number) => call<QueueEntry>("transfer_token", { bookingId, counter }, "staff");
export const setTokenPriority = (bookingId: string, kind: PriorityKind | null) => call<QueueEntry>("set_token_priority", { bookingId, kind }, "staff");
export const getCounterPauses = () => call<CounterPause[]>("get_counter_pauses", {}, "staff");
export const setCounterPaused = (counter: number, paused: boolean) => call<CounterPause[]>("set_counter_paused", { counter, paused }, "staff");
export const getBoard = (branchId: string) => call<Board>("get_board", { branchId });
// Stage 16
export const checkIn = (input: { branchId: string; code: string }) => call<Token>("check_in", input, "customer");
export const createWalkIn = (input: { serviceId: string; name: string; phone?: string; priority?: PriorityKind | null }) =>
  call<WalkInSlip>("create_walk_in", input, "staff");
// Stage 19
export const getPendingFeedback = () => call<PendingFeedback | null>("get_pending_feedback", {}, "customer");
export const giveFeedback = (input: { bookingId: string; stars: number; comment?: string; complaint?: boolean }) =>
  call<FeedbackItem>("give_feedback", input, "customer");
export const listMyFeedback = () => call<FeedbackItem[]>("list_my_feedback", {}, "customer");
export const listFeedback = (filter: { status?: "open" | "resolved" | "all" } = {}) => call<FeedbackItem[]>("list_feedback", filter, C);
export const replyFeedback = (input: { id: string; reply: string; resolve: boolean }) => call<FeedbackItem>("reply_feedback", input, C);
export const getInsights = (days = 28) => call<BranchInsights>("get_insights", { days }, "staff");
export const getBestTimes = (branchId: string) => call<BestTimes | null>("get_best_times", { branchId });
/** Offline demo only: a real database gets sample history from the SQL Editor (select qt.demo_history(...)). */
export const addSampleHistory = async (): Promise<number> => {
  throw new ApiError(409, "err.demo_only");
};
// Stage 18
export const reportMaskCheck = (id: string, docId: string, fullNumbers: number) =>
  call<StaffApplication>("report_mask_check", { id, docId, fullNumbers }, "staff");
export const reassignReview = (id: string, clerkId: string | null) => call<StaffApplication>("reassign_review", { id, clerkId }, "staff");
export const listApplicationsForStaff = (filter: { status?: string; q?: string } = {}) => call<StaffApplication[]>("list_applications_for_staff", filter, "staff");
export const getApplicationForStaff = (id: string) => call<StaffApplication>("get_application_for_staff", { id }, "staff");
export const getStaffDocumentFile = async (id: string, docId: string) =>
  toBlob(await call<{ mime: string; dataB64: string }>("get_staff_document_file", { id, docId }, "staff"));
export const startReview = (id: string) => call<StaffApplication>("start_review", { id }, "staff");
export const setDocCheck = (id: string, docId: string, status: "verified" | "rejected", reason = "") =>
  call<StaffApplication>("set_doc_check", { id, docId, status, reason }, "staff");
export const sendBackToCitizen = (id: string, message: string) => call<StaffApplication>("send_back_to_citizen", { id, message }, "staff");
export const recordAppraisal = (id: string, input: { grossGrams: number; netGrams: number; karat: number; deductions: string }) =>
  call<StaffApplication>("record_appraisal", { id, input }, "staff");
export const forwardToManager = (id: string, recommendation: "approve" | "reject", note: string) =>
  call<StaffApplication>("forward_to_manager", { id, recommendation, note }, "staff");
export const decideApplication = (id: string, decision: "approve" | "reject", note: string) =>
  call<StaffApplication>("decide_application", { id, decision, note }, "staff");
export const returnToClerk = (id: string, note: string) => call<StaffApplication>("return_to_clerk", { id, note }, "staff");
export const getReport = (days = 7) => call<Report>("get_report", { days }, C);
export const exportRows = (kind: ExportKind) => call<string[][]>("export_rows", { kind }, C);
export const getStaffOverview = () => call<StaffOverview>("get_staff_overview", {}, C);

// ---------- privacy and records (supabase/009_secure.sql) ----------
export const getConsent = () => call<Consent | null>("get_consent", {}, U);
export const giveConsent = () => call<Consent>("give_consent", {}, U);
export const listDocumentViews = (id: string) => call<DocView[]>("list_document_views", { id }, U);
export const verifyAuditLog = () => call<AuditCheck>("verify_audit", {}, "admin");
