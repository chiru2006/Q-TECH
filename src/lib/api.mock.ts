/**
 * Q-Tech mock backend: banks, branches, booking, applications, staff consoles.
 *
 * Every screen talks ONLY to this file, so it can be swapped for real HTTP calls later.
 * Data lives in localStorage (files in IndexedDB) so it survives refresh.
 * Errors are ApiError(code, i18nKey, vars) like a real HTTP API.
 * Roles and bank/branch scope are enforced HERE, not just hidden in the UI.
 *
 * WHO SEES WHAT
 *  customer    - own bookings and applications, at any bank
 *  clerk       - one branch: its counter queue and its applications (review, send back, forward)
 *  manager     - one branch: decisions, its clerks, its audit log, overview
 *  admin       - one bank: its services and document lists, branches, managers + clerks, audit log
 *  superadmin  - every bank: switch banks on/off, add bank admins, see the whole audit log
 *  Another bank's or branch's records answer 404, as if they did not exist.
 *
 * PUBLIC + CUSTOMER (name -> output -> who)
 *  register / resendOtp / verifyRegisterOtp / login / logout / getSession       customer sign-up and sign-in (OTP)
 *  requestPasswordReset / resetPassword / getProfile / updateProfile           customer account
 *  listBanks()                             -> Bank[]                  public (active banks)
 *  listBranches(bankId)                    -> Branch[]                public (active branches of an active bank)
 *  listServices({q?, department?, bankId?})-> Service[]               public (search also matches bank names)
 *  getService(id)                          -> Service                 public (active service of an active bank)
 *  getBookableDates()                      -> string[]                customer (next 7 working days, no Sundays)
 *  getAvailableSlots(serviceId, date, branchId) -> SlotInfo[]         customer (slots are per branch)
 *  bookSlot({serviceId, branchId, date, time})  -> Token              customer (one active booking at a time)
 *  rescheduleBooking({date, time})         -> Token                   customer (same service + branch; not once called)
 *  cancelBooking() / getMyToken()                                     customer (own booking)
 *
 * APPLICATIONS (customer side). Files are checked by CONTENT (magic bytes) and size.
 *  startApplication(serviceId, branchId)   -> Application             customer (returns the existing draft if any)
 *  listMyApplications / getApplication / saveApplicationForm          customer (own only; form only while draft)
 *  uploadDocument(id, docId, file, onProg, ai?) -> Application        customer (draft, or a document the clerk rejected)
 *      ai = result of the on-device document check (docAi.ts). Documents marked "strict" are refused when
 *      it is missing, says another document (e.g. Aadhaar in the PAN slot) or could not read it.
 *      "advisory" results are stored for the clerk. A real server must re-run this check itself.
 *  removeDocument / setDocumentRotation / getDocumentFile             customer (same rule)
 *  submitApplication / resubmitApplication / withdrawApplication / discardDraft   customer
 *  trackApplication(number, phone)         -> TrackInfo               public (status, bank and branch only)
 *  saveGoldItems(id, items) / getGoldRate(bankId)                     gold loans: the customer lists the gold (draft only;
 *      RBI limits checked in gold.ts); the rate is public for the estimate
 *  recordAppraisal(id, {grossGrams, netGrams, karat, deductions})     clerk reviewing it: the test at the branch; needed before
 *      recommending approval. setGoldRate(bankId, perGram): bank admin (own bank), superadmin
 *
 * CONSOLES (#/admin and #/staff). Staff accounts live in a SEPARATE store with their own sessions
 * (admin console: one per browser; staff console: one per tab). Password + OTP, lockout, 30 min idle.
 *  adminLogin / adminVerifyOtp / staffLogin / staffVerifyOtp ...      admin+superadmin / clerk+manager
 *  adminListServices / adminGetService / getDepartments               admin (own bank), superadmin (all)
 *  createService(input, bankId?) / updateServiceDetails / updateServiceDocuments(id, docs, base)
 *  setServiceActive / deleteService                                   admin (own bank), superadmin
 *  adminListBanks() / createBranch(bankId, {name, city, address}) / setBranchActive   admin (own bank), superadmin
 *  setBankActive(id, active)                                          superadmin only
 *  setBankFeature(bankId, key, on)                                    admin (own bank), superadmin: booking / apply / aiCheck / gold.
 *      A feature that is off is refused here (409 err.feature_off.*), not just hidden on screen.
 *  updateBranchHours(id, hours) / addHoliday(id, date, name) / removeHoliday(id, date)   admin (own bank), superadmin.
 *      Slots and open days come from the branch's hours; a new holiday cancels that day's tokens and tells each customer.
 *  getReport(7 | 30) / exportRows("applications" | "tokens" | "audit")  manager (branch), admin (bank), superadmin (all)
 *  listStaff / createStaff / setStaffActive / resetStaffPassword      superadmin > admin > manager (nobody changes themselves)
 *  listAuditLog({q?, action?})             -> AuditEntry[]            manager (branch), admin (bank), superadmin (all)
 *  getQueue / callNext / finishToken                                  clerk (own branch)
 *  listApplicationsForStaff / getApplicationForStaff / getStaffDocumentFile   clerk, manager (own branch)
 *  startReview / setDocCheck / sendBackToCitizen / forwardToManager   clerk (four-eyes: reviewer cannot decide)
 *  decideApplication / returnToClerk                                  manager
 *  getStaffOverview()                                                 manager, admin, superadmin (scoped)
 *
 *  getDemoInbox() / clearDemoInbox()       demo only, replaced by real SMS/email
 *  resetDemoData()                         only when the URL contains dev=1
 */
import { SEED_BANKS, SEED_BRANCHES, SEED_SERVICES } from "./seed";
import { checkApplicantForm, kindFromName, uploadProgress, EMPTY_FORM } from "./requirements";
import { AI_KINDS } from "./docRules";
import { checkItems, goldValue, maxLoan, MAX_COIN_GRAMS, MAX_ORNAMENT_GRAMS, type GoldItem, type Karat } from "./gold";
import * as files from "./fileStore";
import { sha256 } from "./sha256";
import {
  ApiError,
  FEATURE_KEYS,
  PRIORITY_KINDS,
  type Board,
  type CounterPause,
  type PriorityKind,
  type BranchHours,
  type ExportKind,
  type FeatureKey,
  type Report,
  type ApplicantForm,
  type Application,
  type AiResult,
  type Bank,
  type Branch,
  type AppStatus,
  type TrackInfo,
  type UploadedFile,
  type AdminServiceRow,
  type AuditAction,
  type AuditEntry,
  type AuditCheck,
  type Consent,
  type DocView,
  type L,
  type LoginChallenge,
  type RequiredDoc,
  type ServiceInput,
  type StaffRole,
  type StaffAccount,
  type StaffApplication,
  type StaffOverview,
  type QueueEntry,
  type StaffSession,
  type Booking,
  type DemoMessage,
  type OtpPurpose,
  type OtpSent,
  type Role,
  type Service,
  type Session,
  type SlotInfo,
  type SlotState,
  type StoredUser,
  type Token,
  type User,
  type WalkInSlip,
  type ForPerson,
  type WaitModel,
  type FeedbackItem,
  type PendingFeedback,
  type BranchInsights,
  type BestTimes,
  type BranchWait,
  type NoShowData,
  RELATIONS,
} from "./types";

const K = {
  users: "qtech.users",
  session: "qtech.session",
  otps: "qtech.otps",
  inbox: "qtech.inbox",
  services: "qtech.services",
  bookings: "qtech.bookings",
  staffUsers: "qtech.staffUsers",
  staffSession: "qtech.staffSession", // admin console
  deskSession: "qtech.deskSession", // staff console (clerk / manager)
  audit: "qtech.audit",
  apps: "qtech.applications",
  appSeq: "qtech.appSeq",
  pauses: "qtech.counterPauses",
  banks: "qtech.banks",
  branches: "qtech.branches",
  dataVersion: "qtech.dataVersion",
  consent: "qtech.consent",
};
/** Bumped when saved data from an older version cannot be used any more (e.g. the move to banks). */
const DATA_VERSION = "banks-2";

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 3;
const RESEND_MS = 30 * 1000;
const LOGIN_MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const STAFF_IDLE_MS = 30 * 60 * 1000; // admin/staff are logged out after 30 minutes of no activity
const AUDIT_MAX = 2000;

interface OtpRecord {
  email: string;
  purpose: OtpPurpose;
  code: string;
  expiresAt: number;
  sentAt: number;
  attempts: number;
}

// ---------- storage helpers ----------
function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value));
}
const delay = () =>
  new Promise<void>((r) => setTimeout(r, 300 + Math.floor(Math.random() * 300)));
const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

async function hash(text: string): Promise<string> {
  const data = new TextEncoder().encode("qtech-demo-salt:" + text);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
const normEmail = (e: string) => e.trim().toLowerCase();
const toUser = (u: StoredUser): User => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  ...(u.bankId ? { bankId: u.bankId } : {}),
  ...(u.branchId ? { branchId: u.branchId } : {}),
});

// ---------- seed ----------
const CLERKS = ["Kavya R", "Imran S", "Divya N", "Arjun P", "Meena K", "Rahul B", "Sneha G", "Vikram T", "Anita D", "Farhan A", "Lakshmi V", "Rohit J"];
const MANAGERS = ["Suresh M", "Priya S", "Ganesh H", "Fatima Z", "Naveen C", "Rekha L", "Mohan R", "Shalini P", "Kiran U", "Deepa A", "Ajay K", "Usha N"];

let seeding: Promise<void> | null = null;
function ensureSeed(): Promise<void> {
  // Several calls can arrive at once; seed only once.
  if (!seeding) seeding = doSeed().finally(() => (seeding = null));
  return seeding;
}

async function doSeed() {
  // banks-1 → banks-2 only added the gold loan: keep everything and add what is new.
  if (localStorage.getItem(K.dataVersion) === JSON.stringify("banks-1")) {
    const svcs = read<Service[]>(K.services, []);
    const have = new Set(svcs.map((x) => x.id));
    write(K.services, [...svcs, ...SEED_SERVICES.filter((x) => !have.has(x.id))]);
    const seedRate = new Map(SEED_BANKS.map((b) => [b.id, b.goldRate]));
    write(K.banks, read<Bank[]>(K.banks, []).map((b) => (b.goldRate ? b : { ...b, goldRate: seedRate.get(b.id) })));
    write(K.dataVersion, DATA_VERSION);
  }
  // Data saved by an older version (government services) does not fit the bank model: start fresh.
  if (localStorage.getItem(K.dataVersion) !== JSON.stringify(DATA_VERSION)) {
    Object.values(K).forEach((k) => localStorage.removeItem(k));
    await files.clearFiles().catch(() => {});
    try {
      sessionStorage.removeItem(K.deskSession);
    } catch {
      /* not in a browser */
    }
    write(K.dataVersion, DATA_VERSION);
  }
  const users = read<StoredUser[]>(K.users, []);
  if (users.length === 0) {
    users.push({
      id: "u-demo-customer",
      name: "Demo Customer",
      email: "customer@demo.com",
      phone: "9876543210",
      role: "customer",
      passwordHash: await hash("Demo@1234"),
      verified: true,
      failedLogins: 0,
      lockedUntil: 0,
    });
    write(K.users, users);
  }
  if (localStorage.getItem(K.banks) === null) write(K.banks, SEED_BANKS);
  if (localStorage.getItem(K.branches) === null) write(K.branches, SEED_BRANCHES);
  if (localStorage.getItem(K.services) === null) write(K.services, SEED_SERVICES);
  if (read<StoredUser[]>(K.staffUsers, []).length > 0) return;
  // Office accounts: one platform super-admin, one admin per bank, a manager and a clerk per branch.
  const pw = { super: await hash("Super@1234"), admin: await hash("Admin@1234"), manager: await hash("Manager@1234"), clerk: await hash("Clerk@1234") };
  const base = { verified: true, failedLogins: 0, lockedUntil: 0, createdAt: 0 };
  const staff: StoredUser[] = [
    { ...base, id: "u-super", name: "Platform Administrator", email: "super@qtech.in", phone: "9000000000", role: "superadmin", passwordHash: pw.super },
  ];
  let n = 1;
  for (const b of SEED_BANKS)
    staff.push({ ...base, id: `u-admin-${b.id}`, name: `${b.short} Bank Admin`, email: `admin.${b.id}@qtech.in`, phone: "90000001" + String(n++).padStart(2, "0"), role: "admin", passwordHash: pw.admin, bankId: b.id });
  SEED_BRANCHES.forEach((br, i) => {
    const bank = SEED_BANKS.find((b) => b.id === br.bankId)!;
    const tag = `${bank.short} ${br.name.en}`;
    staff.push({ ...base, id: `u-mgr-${br.id}`, name: `${MANAGERS[i % 12]} (Manager, ${tag})`, email: `manager.${br.id}@qtech.in`, phone: "90000002" + String(i).padStart(2, "0"), role: "manager", passwordHash: pw.manager, bankId: br.bankId, branchId: br.id });
    staff.push({ ...base, id: `u-clerk-${br.id}`, name: `${CLERKS[i % 12]} (Clerk, ${tag})`, email: `clerk.${br.id}@qtech.in`, phone: "90000003" + String(i).padStart(2, "0"), role: "clerk", passwordHash: pw.clerk, bankId: br.bankId, branchId: br.id });
  });
  // A second clerk at SBI Vijayanagar, to show that two clerks never review the same application at once.
  staff.push({ ...base, id: "u-clerk2-sbi-vjn", name: "Imran S (Clerk, SBI Vijayanagar)", email: "clerk2.sbi-vjn@qtech.in", phone: "9000000400", role: "clerk", passwordHash: pw.clerk, bankId: "sbi", branchId: "sbi-vjn" });
  write(K.staffUsers, staff);
}

// ---------- validation ----------
function validateEmail(email: string) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
    throw new ApiError(422, "err.email_invalid");
}
function validatePhone(phone: string) {
  if (!/^\d{10}$/.test(phone.trim())) throw new ApiError(422, "err.phone_invalid");
}
function validatePassword(pw: string) {
  if (pw.length < 8 || !/\d/.test(pw)) throw new ApiError(422, "err.password_weak");
}
function validateName(name: string) {
  if (name.trim().length < 2) throw new ApiError(422, "err.name_required");
}

// ---------- session ----------
export function getSession(): Session | null {
  return read<Session | null>(K.session, null);
}
function requireUser(roles?: Role[]): User {
  const s = getSession();
  if (!s) throw new ApiError(401, "err.not_logged_in");
  if (roles && !roles.includes(s.user.role)) throw new ApiError(403, "err.forbidden");
  return s.user;
}
function startSession(u: StoredUser): Session {
  const session: Session = { token: uid(), user: toUser(u) };
  write(K.session, session);
  return session;
}

// ---------- OTP (real behaviour, simulated delivery) ----------
function createOtp(email: string, purpose: OtpPurpose): OtpSent {
  const otps = read<OtpRecord[]>(K.otps, []).filter(
    (o) => !(o.email === email && o.purpose === purpose),
  );
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const now = Date.now();
  otps.push({ email, purpose, code, expiresAt: now + OTP_TTL_MS, sentAt: now, attempts: 0 });
  write(K.otps, otps);
  const inbox = read<DemoMessage[]>(K.inbox, []);
  inbox.unshift({ id: uid(), to: email, code, purpose, sentAt: now });
  write(K.inbox, inbox.slice(0, 20));
  return { resendAfterSeconds: RESEND_MS / 1000, expiresInSeconds: OTP_TTL_MS / 1000 };
}
function checkOtp(email: string, purpose: OtpPurpose, code: string) {
  const otps = read<OtpRecord[]>(K.otps, []);
  const rec = otps.find((o) => o.email === email && o.purpose === purpose);
  if (!rec) throw new ApiError(400, "err.otp_none");
  if (Date.now() > rec.expiresAt) {
    write(K.otps, otps.filter((o) => o !== rec));
    throw new ApiError(400, "err.otp_expired");
  }
  if (rec.attempts >= OTP_MAX_ATTEMPTS) throw new ApiError(429, "err.otp_locked");
  if (rec.code !== code.trim()) {
    rec.attempts += 1;
    write(K.otps, otps);
    if (rec.attempts >= OTP_MAX_ATTEMPTS) throw new ApiError(429, "err.otp_locked");
    throw new ApiError(400, "err.otp_wrong", { left: OTP_MAX_ATTEMPTS - rec.attempts });
  }
  write(K.otps, otps.filter((o) => o !== rec));
}

/** A text message to a citizen. Shown in the demo inbox; sms = also "sent" by SMS to their phone. */
function notify(userId: string, text: L, sms = false) {
  const u = read<StoredUser[]>(K.users, []).find((x) => x.id === userId);
  if (!u) return;
  const inbox = read<DemoMessage[]>(K.inbox, []);
  inbox.unshift({ id: uid(), to: u.email, text, purpose: "notice", sentAt: Date.now(), ...(sms && u.phone ? { sms: maskPhone(u.phone) } : {}) });
  write(K.inbox, inbox.slice(0, 20));
}
/** Stage 16: "+91 XXXXXX1234". The full number is never shown in messages or on screens. */
const maskPhone = (p: string) => "+91 XXXXXX" + p.slice(-4);
/** Stage 16: tell the person a token belongs to: their account (email + SMS), or a walk-in's phone by SMS. */
function tell(b: Booking, text: L, sms = false) {
  if (b.userId) {
    notify(b.userId, text, sms);
    // Booked for a family member: they get the SMS on their own phone too.
    if (sms && b.forPerson?.phone) tellFamily(b, text, true);
    return;
  }
  if (!b.walkin?.phone) return;
  const inbox = read<DemoMessage[]>(K.inbox, []);
  inbox.unshift({ id: uid(), to: maskPhone(b.walkin.phone), text, purpose: "notice", sentAt: Date.now(), sms: maskPhone(b.walkin.phone) });
  write(K.inbox, inbox.slice(0, 20));
}

// ---------- public API ----------
export async function register(input: {
  name: string;
  email: string;
  phone: string;
  password: string;
}): Promise<OtpSent> {
  await delay();
  await ensureSeed();
  validateName(input.name);
  validateEmail(input.email);
  validatePhone(input.phone);
  validatePassword(input.password);
  const email = normEmail(input.email);
  const users = read<StoredUser[]>(K.users, []);
  const existing = users.find((u) => u.email === email);
  if (existing && existing.verified) throw new ApiError(409, "err.email_taken");
  const record: StoredUser = {
    id: existing?.id ?? uid(),
    name: input.name.trim(),
    email,
    phone: input.phone.trim(),
    role: "customer", // register ALWAYS creates a customer
    passwordHash: await hash(input.password),
    verified: false,
    failedLogins: 0,
    lockedUntil: 0,
  };
  write(K.users, [...users.filter((u) => u.email !== email), record]);
  return createOtp(email, "register");
}

export async function resendOtp(emailRaw: string, purpose: OtpPurpose): Promise<OtpSent> {
  await delay();
  await ensureSeed();
  if (purpose === "admin-login" || purpose === "staff-login") throw new ApiError(400, "err.forbidden");
  const email = normEmail(emailRaw);
  const rec = read<OtpRecord[]>(K.otps, []).find((o) => o.email === email && o.purpose === purpose);
  if (rec) {
    const wait = RESEND_MS - (Date.now() - rec.sentAt);
    if (wait > 0) throw new ApiError(429, "err.otp_wait", { s: Math.ceil(wait / 1000) });
  }
  const users = read<StoredUser[]>(K.users, []);
  if (!users.some((u) => u.email === email)) throw new ApiError(404, "err.no_account");
  return createOtp(email, purpose);
}

export async function verifyRegisterOtp(emailRaw: string, code: string): Promise<Session> {
  await delay();
  await ensureSeed();
  const email = normEmail(emailRaw);
  if (!/^\d{6}$/.test(code.trim())) throw new ApiError(422, "err.otp_format");
  checkOtp(email, "register", code);
  const users = read<StoredUser[]>(K.users, []);
  const u = users.find((x) => x.email === email);
  if (!u) throw new ApiError(404, "err.no_account");
  u.verified = true;
  write(K.users, users);
  return startSession(u);
}

export async function login(emailRaw: string, password: string): Promise<Session> {
  await delay();
  await ensureSeed();
  validateEmail(emailRaw);
  const email = normEmail(emailRaw);
  const users = read<StoredUser[]>(K.users, []);
  const u = users.find((x) => x.email === email);
  // Customer site: staff and admin accounts can never sign in here.
  if (!u || u.role !== "customer") throw new ApiError(401, "err.invalid_credentials");
  if (u.lockedUntil > Date.now()) {
    throw new ApiError(429, "err.locked", { m: Math.ceil((u.lockedUntil - Date.now()) / 60000) });
  }
  const ok = u.passwordHash === (await hash(password));
  if (!ok) {
    u.failedLogins += 1;
    if (u.failedLogins >= LOGIN_MAX_FAILS) {
      u.lockedUntil = Date.now() + LOCK_MS;
      u.failedLogins = 0;
      write(K.users, users);
      throw new ApiError(429, "err.locked", { m: 5 });
    }
    write(K.users, users);
    throw new ApiError(401, "err.invalid_credentials");
  }
  if (!u.verified) throw new ApiError(403, "err.not_verified");
  u.failedLogins = 0;
  write(K.users, users);
  return startSession(u);
}

export async function logout(): Promise<void> {
  await delay();
  localStorage.removeItem(K.session);
}

export async function requestPasswordReset(emailRaw: string): Promise<OtpSent> {
  await delay();
  await ensureSeed();
  validateEmail(emailRaw);
  const email = normEmail(emailRaw);
  const users = read<StoredUser[]>(K.users, []);
  const u = users.find((x) => x.email === email && x.role === "customer");
  if (!u) throw new ApiError(404, "err.no_account");
  return createOtp(email, "reset");
}

export async function resetPassword(
  emailRaw: string,
  code: string,
  newPassword: string,
): Promise<void> {
  await delay();
  await ensureSeed();
  const email = normEmail(emailRaw);
  validatePassword(newPassword);
  if (!/^\d{6}$/.test(code.trim())) throw new ApiError(422, "err.otp_format");
  checkOtp(email, "reset", code);
  const users = read<StoredUser[]>(K.users, []);
  const u = users.find((x) => x.email === email);
  if (!u) throw new ApiError(404, "err.no_account");
  u.passwordHash = await hash(newPassword);
  u.failedLogins = 0;
  u.lockedUntil = 0;
  write(K.users, users);
}

export async function getProfile(): Promise<User> {
  await delay();
  await ensureSeed();
  const me = requireUser();
  const u = read<StoredUser[]>(K.users, []).find((x) => x.id === me.id);
  if (!u) throw new ApiError(401, "err.not_logged_in");
  return toUser(u);
}

export async function updateProfile(input: { name: string; phone: string }): Promise<User> {
  await delay();
  const me = requireUser();
  validateName(input.name);
  validatePhone(input.phone);
  const users = read<StoredUser[]>(K.users, []);
  const u = users.find((x) => x.id === me.id);
  if (!u) throw new ApiError(401, "err.not_logged_in");
  u.name = input.name.trim();
  u.phone = input.phone.trim();
  write(K.users, users);
  const session = getSession();
  if (session) write(K.session, { ...session, user: toUser(u) });
  return toUser(u);
}

// ---------- services and booking (Stage 2) ----------
const pad = (n: number) => String(n).padStart(2, "0");
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Hours a branch uses until its bank admin changes them: 15-minute slots, 10:00-13:00 and 14:00-17:00, closed Sundays. */
export const DEFAULT_HOURS: BranchHours = { open: "10:00", close: "17:00", breakFrom: "13:00", breakTo: "14:00", slotMinutes: 15, closedDays: [0], holidays: [] };
const hoursOf = (br?: Branch | null): BranchHours => ({ ...DEFAULT_HOURS, ...(br?.hours ?? {}) });
const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const hm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** The bookable times of a branch on any open day. One booking per service per slot. */
function slotTimes(br?: Branch | null): string[] {
  const h = hoursOf(br);
  const out: string[] = [];
  const b0 = h.breakFrom ? mins(h.breakFrom) : -1;
  const b1 = h.breakTo ? mins(h.breakTo) : -1;
  for (let m = mins(h.open); m + h.slotMinutes <= mins(h.close); m += h.slotMinutes) if (!(m >= b0 && m < b1)) out.push(hm(m));
  return out;
}

/** The next 7 days the branch is open (weekly closed days and holidays skipped). */
function bookableDates(br?: Branch | null): string[] {
  const h = hoursOf(br);
  const out: string[] = [];
  const d = new Date();
  for (let i = 0; i < 30 && out.length < 7; i++) {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
    const ymd = localDate(day);
    if (!h.closedDays.includes(day.getDay()) && !h.holidays.some((x) => x.date === ymd)) out.push(ymd);
  }
  return out;
}

/** Bank feature switches: on unless the bank admin turned one off. */
const feat = (bankId: string, key: FeatureKey) => loadBanks().find((b) => b.id === bankId)?.features?.[key] !== false;
function needFeature(bankId: string, key: FeatureKey) {
  if (!feat(bankId, key)) throw new ApiError(409, "err.feature_off." + key);
}

/** Older saved data may lack the version fields; fill them in. */
const loadServices = () =>
  read<Service[]>(K.services, []).map((x) => ({
    ...x,
    docVersion: x.docVersion ?? 1,
    updatedAt: x.updatedAt ?? 0,
    updatedBy: x.updatedBy ?? "Starter data",
  }));
const loadBanks = () => read<Bank[]>(K.banks, []);
const loadBranches = () => read<Branch[]>(K.branches, []);

function loadBookings(): Booking[] {
  const all = read<Booking[]>(K.bookings, []);
  const today = localDate(new Date());
  let changed = false;
  for (const b of all)
    if (b.status === "booked" && b.date < today) {
      b.status = "expired";
      changed = true;
    }
  if (changed) write(K.bookings, all);
  return all;
}

const activeOf = (userId: string, all: Booking[]) =>
  all.find((b) => b.userId === userId && b.status === "booked");

/** Each branch has its own counters, so the same time can be booked at two branches. */
function slotState(serviceId: string, branchId: string, date: string, time: string, all: Booking[], me: string): SlotState {
  const holder = all.find(
    (b) => b.status === "booked" && !b.walkin && b.serviceId === serviceId && b.branchId === branchId && b.date === date && b.time === time,
  );
  if (holder) return holder.userId === me ? "mine" : "taken";
  const now = new Date();
  if (date === localDate(now) && time <= `${pad(now.getHours())}:${pad(now.getMinutes())}`) return "past";
  return "free";
}

function checkSlotInput(date: string, time: string | null, br: Branch) {
  if (!bookableDates(br).includes(date)) throw new ApiError(422, "err.date_invalid");
  if (time !== null && !slotTimes(br).includes(time)) throw new ApiError(422, "err.slot_invalid");
}

function findService(id: string): Service {
  const svc = loadServices().find((x) => x.id === id);
  if (!svc) throw new ApiError(404, "err.service_not_found");
  return svc;
}
const bankIsActive = (bankId: string) => !!loadBanks().find((b) => b.id === bankId && b.active);
/** Citizens may only use services that are active, of a bank that is active. */
function activeService(id: string): Service {
  const svc = findService(id);
  if (!svc.active || !bankIsActive(svc.bankId) || (svc.gold && !feat(svc.bankId, "gold"))) throw new ApiError(404, "err.service_not_found");
  return svc;
}
/** The branch must be open and belong to the service's bank. */
function branchFor(svc: Service, branchId: string): Branch {
  const br = loadBranches().find((x) => x.id === branchId);
  if (!br || !br.active || br.bankId !== svc.bankId) throw new ApiError(422, "err.branch_invalid");
  return br;
}
const nameOf = (list: { id: string; name: L }[], id: string): L => list.find((x) => x.id === id)?.name ?? { en: "—", hi: "—", kn: "—" };

function nextNumber(svc: Service, branchId: string, date: string, all: Booking[]): string {
  const count = all.filter((b) => b.serviceId === svc.id && b.branchId === branchId && b.date === date).length;
  return `${svc.prefix}-${String(count + 1).padStart(3, "0")}`;
}

/**
 * The order tokens are called in: the priority queue first, then everyone by slot time,
 * then people who missed their turn (in the order they missed it).
 */
const queueRank = (b: Booking) => (b.skippedAt ? 2 : b.priority ? 0 : 1);
// Stage 16: inside each of those groups, people who have checked in at the branch come first.
function queueOrder(x: Booking, y: Booking): number {
  const r = queueRank(x) - queueRank(y);
  if (r) return r;
  const a = (x.arrivedAt ? 0 : 1) - (y.arrivedAt ? 0 : 1);
  if (a) return a;
  if (x.skippedAt && y.skippedAt) return x.skippedAt - y.skippedAt;
  return x.time.localeCompare(y.time) || x.createdAt - y.createdAt;
}

function toToken(b: Booking, all: Booking[]): Token {
  const svc = loadServices().find((x) => x.id === b.serviceId);
  const ahead = all.filter(
    (x) => x.id !== b.id && x.status === "booked" && x.serviceId === b.serviceId && x.branchId === b.branchId && x.date === b.date && queueOrder(x, b) < 0,
  ).length;
  return {
    id: b.id,
    number: b.number,
    serviceId: b.serviceId,
    service: svc?.name ?? { en: "—", hi: "—", kn: "—" },
    bank: nameOf(loadBanks(), svc?.bankId ?? ""),
    branch: nameOf(loadBranches(), b.branchId),
    bankId: svc?.bankId ?? "",
    branchId: b.branchId,
    date: b.date,
    time: b.time,
    peopleAhead: ahead,
    ...waitOf(b, all, ahead, svc?.avgMinutes ?? 10),
    qr: `QTECH|${b.number}|${b.id}|${b.date}|${b.time}`,
    ...(b.forPerson ? { forPerson: { name: b.forPerson.name, relation: b.forPerson.relation, ...(b.forPerson.phone ? { phone: maskPhone(b.forPerson.phone) } : {}) } } : {}),
    ...(b.called ? { called: { counter: b.called.counter, at: b.called.at } } : {}),
    ...(b.priority ? { priority: b.priority.kind } : {}),
    ...(b.skippedAt && !b.called ? { skipped: true } : {}),
    ...(b.arrivedAt ? { arrived: true } : {}),
  };
}

/** The banks a citizen can choose from. */
export async function listBanks(): Promise<Bank[]> {
  await delay();
  await ensureSeed();
  return loadBanks().filter((b) => b.active);
}

/** Open branches of one bank. */
export async function listBranches(bankId: string): Promise<Branch[]> {
  await delay();
  await ensureSeed();
  return loadBranches()
    .filter((b) => b.bankId === bankId && b.active)
    .sort((a, b) => a.name.en.localeCompare(b.name.en));
}

export async function listServices(filter: { q?: string; department?: string; bankId?: string } = {}): Promise<Service[]> {
  await delay();
  await ensureSeed();
  const q = (filter.q ?? "").trim().toLowerCase();
  const banks = loadBanks();
  return loadServices()
    .filter((s) => s.active && bankIsActive(s.bankId) && (!s.gold || feat(s.bankId, "gold")))
    .filter((s) => !filter.bankId || s.bankId === filter.bankId)
    .filter((s) => !filter.department || s.department.en === filter.department)
    .filter((s) => {
      if (!q) return true;
      const bank = banks.find((b) => b.id === s.bankId);
      return [s.name, s.department, s.description, ...(bank ? [bank.name, { en: bank.short, hi: "", kn: "" }] : [])].some((t) =>
        Object.values(t).some((v) => v.toLowerCase().includes(q)),
      );
    })
    .sort((a, b) => a.bankId.localeCompare(b.bankId) || a.name.en.localeCompare(b.name.en))
    .map(asOffered);
}

/** What customers are shown: when the bank has the document check switched off, documents carry no check. */
const noAi = (docs: RequiredDoc[]) => docs.map(({ ai: _ai, ...d }) => d);
const asOffered = (svc: Service): Service => (feat(svc.bankId, "aiCheck") ? svc : { ...svc, documents: noAi(svc.documents) });

export async function getService(id: string): Promise<Service> {
  await delay();
  await ensureSeed();
  return asOffered(activeService(id));
}

/** Open days of a branch (or the default week when no branch is chosen yet). */
export async function getBookableDates(branchId?: string): Promise<string[]> {
  await delay();
  await ensureSeed();
  requireUser(["customer"]);
  return bookableDates(branchId ? loadBranches().find((b) => b.id === branchId) : null);
}

export async function getAvailableSlots(serviceId: string, date: string, branchId: string): Promise<SlotInfo[]> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const svc = activeService(serviceId);
  needFeature(svc.bankId, "booking");
  const br = branchFor(svc, branchId);
  checkSlotInput(date, null, br);
  const all = loadBookings();
  return slotTimes(br).map((time) => ({ time, state: slotState(serviceId, branchId, date, time, all, me.id) }));
}

export async function bookSlot(input: { serviceId: string; branchId: string; date: string; time: string; priority?: PriorityKind; forPerson?: ForPerson }): Promise<Token> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const svc = findService(input.serviceId);
  if (!svc.active || !bankIsActive(svc.bankId)) throw new ApiError(409, "err.service_inactive");
  needFeature(svc.bankId, "booking");
  const br = branchFor(svc, input.branchId);
  checkSlotInput(input.date, input.time, br);
  const all = loadBookings();
  if (activeOf(me.id, all)) throw new ApiError(409, "err.already_booked");
  const st = slotState(svc.id, input.branchId, input.date, input.time, all, me.id);
  if (st === "past") throw new ApiError(409, "err.slot_past");
  if (st === "taken") throw new ApiError(409, "err.slot_taken");
  // Priority queue: the customer says why; the branch checks at the counter and can move them back.
  if (input.priority !== undefined && !PRIORITY_KINDS.includes(input.priority)) throw new ApiError(422, "err.priority_kind");
  if (input.priority) needFeature(svc.bankId, "priority");
  const forPerson = cleanForPerson(input.forPerson);
  const b: Booking = {
    id: uid(),
    userId: me.id,
    serviceId: svc.id,
    branchId: input.branchId,
    date: input.date,
    time: input.time,
    number: nextNumber(svc, input.branchId, input.date, all),
    status: "booked",
    createdAt: Date.now(),
    ...(input.priority ? { priority: { kind: input.priority, by: "customer" as const, at: Date.now() } } : {}),
    ...(forPerson ? { forPerson } : {}),
  };
  const next = [...all, b];
  write(K.bookings, next);
  if (forPerson?.phone) tellFamily(b, bookedText(b, me.name), true);
  return toToken(b, next);
}

/** Move the active token to another date/time at the same branch. */
export async function rescheduleBooking(input: { date: string; time: string; branchId?: string }): Promise<Token> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const all = loadBookings();
  const b = activeOf(me.id, all);
  if (!b) throw new ApiError(404, "err.no_booking");
  if (b.called) throw new ApiError(409, "err.already_called");
  const svc = findService(b.serviceId);
  needFeature(svc.bankId, "booking");
  // Stage 20: may also move to another branch of the same bank (the service is offered at all of them).
  const toBranch = input.branchId || b.branchId;
  checkSlotInput(input.date, input.time, branchFor(svc, toBranch));
  const st = slotState(svc.id, toBranch, input.date, input.time, all, me.id);
  if (st === "past") throw new ApiError(409, "err.slot_past");
  if (st === "taken") throw new ApiError(409, "err.slot_taken");
  if (st !== "mine") {
    if (input.date !== b.date || toBranch !== b.branchId) b.number = nextNumber(svc, toBranch, input.date, all);
    b.branchId = toBranch;
    b.date = input.date;
    b.time = input.time;
    // A new time: check in again on the day, and the "your turn is close" alert can come again.
    delete b.arrivedAt;
    delete b.nearAlertedAt;
    delete b.skippedAt;
    write(K.bookings, all);
    tell(b, movedText(b), true);
  }
  return toToken(b, all);
}

export async function cancelBooking(): Promise<void> {
  await delay();
  const me = requireUser(["customer"]);
  const all = loadBookings();
  const b = activeOf(me.id, all);
  if (!b) throw new ApiError(404, "err.no_booking");
  b.status = "cancelled";
  write(K.bookings, all);
}

/** Tokens only exist after booking, so a new customer has none. */
export async function getMyToken(): Promise<Token | null> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const all = loadBookings();
  const b = activeOf(me.id, all);
  return b ? toToken(b, all) : null;
}

export async function getDemoInbox(): Promise<DemoMessage[]> {
  return read<DemoMessage[]>(K.inbox, []);
}
export async function clearDemoInbox(): Promise<void> {
  write(K.inbox, []);
}

export async function resetDemoData(): Promise<void> {
  const dev = location.search.includes("dev=1") || location.hash.includes("dev=1");
  if (!dev) throw new ApiError(403, "err.forbidden");
  Object.values(K).forEach((k) => localStorage.removeItem(k));
  await files.clearFiles().catch(() => {});
  try {
    sessionStorage.removeItem(K.deskSession);
  } catch {
    /* not in a browser */
  }
}

// =====================================================================
// ADMIN CONSOLE
// =====================================================================

type Actor = { id: string; name: string; email: string; role: AuditEntry["actorRole"]; bankId?: string; branchId?: string };
const actorOf = (u: User): Actor => ({ id: u.id, name: u.name, email: u.email, role: u.role, bankId: u.bankId, branchId: u.branchId });

/** Every entry records the bank and branch it belongs to, so each office reads only its own. */
function audit(
  actor: Actor,
  action: AuditAction,
  extra: { targetId?: string; targetName?: L; detail?: Record<string, string | number>; bankId?: string; branchId?: string } = {},
) {
  const log = read<AuditEntry[]>(K.audit, []);
  const bankId = extra.bankId ?? actor.bankId;
  const branchId = extra.branchId ?? actor.branchId;
  const e: AuditEntry = {
    id: uid(),
    at: Date.now(),
    actorId: actor.id,
    actorName: actor.name,
    actorEmail: actor.email,
    actorRole: actor.role,
    action,
    ...extra,
    ...(bankId ? { bankId } : {}),
    ...(branchId ? { branchId } : {}),
  };
  // Hash chain: this entry's fingerprint covers the previous one's, so any later change shows up.
  e.prevHash = log[0]?.hash ?? ZERO_HASH;
  e.hash = chainHash(e.prevHash, e);
  log.unshift(e);
  write(K.audit, log.slice(0, AUDIT_MAX));
}

const ZERO_HASH = "0".repeat(64);
const auditText = (e: AuditEntry) =>
  [e.id, e.at, e.actorId, e.actorName, e.actorEmail, e.actorRole, e.action, e.bankId ?? "", e.branchId ?? "", e.targetId ?? "",
    e.targetName ? JSON.stringify(e.targetName) : "", e.detail ? JSON.stringify(e.detail) : ""].join("|");
const chainHash = (prev: string, e: AuditEntry) => sha256(prev + "|" + auditText(e));

// ---------- consoles: admin (#/admin) and staff (#/staff) ----------
// Each console has its OWN session, like a separate login token. A browser tab says which
// console it is (selectConsole), so an admin tab and a staff tab never mix up who is acting.
type Realm = "admin" | "staff";
const REALM_ROLES: Record<Realm, StaffRole[]> = { admin: ["admin", "superadmin"], staff: ["clerk", "manager"] };
const OTP_FOR: Record<Realm, OtpPurpose> = { admin: "admin-login", staff: "staff-login" };
const sessionKey = (r: Realm) => (r === "admin" ? K.staffSession : K.deskSession);
let consoleRealm: Realm = "admin";

/** The admin console calls this with "admin", the staff console with "staff". */
export function selectConsole(r: Realm) {
  consoleRealm = r;
}

// The staff session lives in THIS TAB only (sessionStorage), like a separate counter computer:
// a clerk and a manager can work side by side in two tabs of one browser without taking over each other.
const storeFor = (r: Realm): Storage =>
  r === "staff" && typeof sessionStorage !== "undefined" ? sessionStorage : localStorage;
function readConsoleSession(r: Realm): StaffSession | null {
  try {
    const raw = storeFor(r).getItem(sessionKey(r));
    return raw ? (JSON.parse(raw) as StaffSession) : null;
  } catch {
    return null;
  }
}
const writeConsoleSession = (r: Realm, s: StaffSession) => storeFor(r).setItem(sessionKey(r), JSON.stringify(s));
const dropConsoleSession = (r: Realm) => storeFor(r).removeItem(sessionKey(r));
function liveSession(r: Realm): StaffSession | null {
  const s = readConsoleSession(r);
  if (!s || s.realm !== r || s.expiresAt < Date.now()) return null;
  return s;
}

/** The admin console uses this on load. Expired or missing = null. */
export function getAdminSession(): StaffSession | null {
  return liveSession("admin");
}
/** The staff console (clerks and managers) uses this on load. */
export function getStaffSession(): StaffSession | null {
  return liveSession("staff");
}

/**
 * Every office-side function starts here. Checks, in order: signed in to THIS console
 * (a customer session never counts), not idle too long, account still exists and is
 * not disabled, role allowed. Each successful call extends the idle timer.
 */
function requireStaff(roles: StaffRole[]): User {
  const r = consoleRealm;
  const s = readConsoleSession(r);
  if (!s || s.realm !== r) throw new ApiError(401, "err.not_logged_in");
  if (s.expiresAt < Date.now()) {
    dropConsoleSession(r);
    audit(actorOf(s.user), "auth.timeout", { detail: { realm: r } });
    throw new ApiError(401, "err.session_expired");
  }
  const acct = read<StoredUser[]>(K.staffUsers, []).find((u) => u.id === s.user.id);
  if (!acct || !REALM_ROLES[r].includes(acct.role as StaffRole)) {
    dropConsoleSession(r);
    throw new ApiError(401, "err.not_logged_in");
  }
  if (acct.disabled) {
    dropConsoleSession(r);
    throw new ApiError(401, "err.account_disabled");
  }
  if (!roles.includes(acct.role as StaffRole)) throw new ApiError(403, "err.forbidden");
  writeConsoleSession(r, { ...s, user: toUser(acct), expiresAt: Date.now() + STAFF_IDLE_MS });
  return toUser(acct);
}

async function consoleLogin(r: Realm, emailRaw: string, password: string): Promise<LoginChallenge> {
  await delay();
  await ensureSeed();
  validateEmail(emailRaw);
  const email = normEmail(emailRaw);
  const staff = read<StoredUser[]>(K.staffUsers, []);
  const u = staff.find((x) => x.email === email);
  // Same message for "no such account here" and "wrong password", so nobody can probe which emails are staff.
  if (!u || !REALM_ROLES[r].includes(u.role as StaffRole)) {
    audit({ id: "-", name: "-", email: email.slice(0, 100), role: "unknown" }, "auth.login_failed", {
      detail: { reason: "unknown_account", realm: r },
    });
    throw new ApiError(401, "err.invalid_credentials");
  }
  if (u.lockedUntil > Date.now()) {
    throw new ApiError(429, "err.locked", { m: Math.ceil((u.lockedUntil - Date.now()) / 60000) });
  }
  if (u.passwordHash !== (await hash(password))) {
    u.failedLogins += 1;
    if (u.failedLogins >= LOGIN_MAX_FAILS) {
      u.lockedUntil = Date.now() + LOCK_MS;
      u.failedLogins = 0;
      write(K.staffUsers, staff);
      audit(actorOf(u), "auth.locked", { detail: { minutes: LOCK_MS / 60000, realm: r } });
      throw new ApiError(429, "err.locked", { m: LOCK_MS / 60000 });
    }
    write(K.staffUsers, staff);
    audit(actorOf(u), "auth.login_failed", { detail: { reason: "wrong_password", realm: r } });
    throw new ApiError(401, "err.invalid_credentials");
  }
  if (u.disabled) {
    audit(actorOf(u), "auth.login_failed", { detail: { reason: "disabled", realm: r } });
    throw new ApiError(403, "err.account_disabled");
  }
  // Password is right. The session only starts after the OTP (second factor).
  return { email, otp: createOtp(email, OTP_FOR[r]) };
}

async function consoleResendOtp(r: Realm, emailRaw: string): Promise<OtpSent> {
  await delay();
  await ensureSeed();
  const email = normEmail(emailRaw);
  // A code can only be re-sent while a password-checked login is waiting.
  const rec = read<OtpRecord[]>(K.otps, []).find((o) => o.email === email && o.purpose === OTP_FOR[r]);
  if (!rec || Date.now() > rec.expiresAt) throw new ApiError(400, "err.login_again");
  const wait = RESEND_MS - (Date.now() - rec.sentAt);
  if (wait > 0) throw new ApiError(429, "err.otp_wait", { s: Math.ceil(wait / 1000) });
  return createOtp(email, OTP_FOR[r]);
}

async function consoleVerifyOtp(r: Realm, emailRaw: string, code: string): Promise<StaffSession> {
  await delay();
  await ensureSeed();
  const email = normEmail(emailRaw);
  if (!/^\d{6}$/.test(code.trim())) throw new ApiError(422, "err.otp_format");
  const staff = read<StoredUser[]>(K.staffUsers, []);
  const u = staff.find((x) => x.email === email && REALM_ROLES[r].includes(x.role as StaffRole));
  if (!u || u.disabled) throw new ApiError(400, "err.login_again");
  try {
    checkOtp(email, OTP_FOR[r], code);
  } catch (e) {
    if (e instanceof ApiError && (e.key === "err.otp_none" || e.key === "err.otp_expired"))
      throw new ApiError(400, "err.login_again");
    if (e instanceof ApiError && e.key === "err.otp_locked") {
      // Stricter than customers: too many wrong codes throws away the login; start again with the password.
      write(K.otps, read<OtpRecord[]>(K.otps, []).filter((o) => !(o.email === email && o.purpose === OTP_FOR[r])));
      audit(actorOf(u), "auth.otp_failed", { detail: { realm: r } });
      throw new ApiError(429, "err.admin_otp_locked");
    }
    throw e;
  }
  u.failedLogins = 0;
  write(K.staffUsers, staff);
  // When this person last signed in (shown in the console, so they can spot a sign-in that was not theirs).
  const lastLoginAt = read<AuditEntry[]>(K.audit, []).find((e) => e.action === "auth.login" && e.actorId === u.id)?.at ?? null;
  const session: StaffSession = { token: uid(), user: toUser(u), realm: r, expiresAt: Date.now() + STAFF_IDLE_MS, lastLoginAt };
  writeConsoleSession(r, session);
  audit(actorOf(u), "auth.login", { detail: { realm: r } });
  return session;
}

async function consoleLogout(r: Realm): Promise<void> {
  await delay();
  const s = readConsoleSession(r);
  if (s) audit(actorOf(s.user), "auth.logout", { detail: { realm: r } });
  dropConsoleSession(r);
}

export const adminLogin = (email: string, password: string) => consoleLogin("admin", email, password);
export const adminResendOtp = (email: string) => consoleResendOtp("admin", email);
export const adminVerifyOtp = (email: string, code: string) => consoleVerifyOtp("admin", email, code);
export const adminLogout = () => consoleLogout("admin");
export const staffLogin = (email: string, password: string) => consoleLogin("staff", email, password);
export const staffResendOtp = (email: string) => consoleResendOtp("staff", email);
export const staffVerifyOtp = (email: string, code: string) => consoleVerifyOtp("staff", email, code);
export const staffLogout = () => consoleLogout("staff");

// ---------- services: validation ----------
const cleanL = (x: Partial<L> | undefined): L => ({
  en: (x?.en ?? "").trim(),
  hi: (x?.hi ?? "").trim(),
  kn: (x?.kn ?? "").trim(),
});
const isInt = (n: unknown, min: number, max: number) =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

function cleanServiceInput(input: ServiceInput, selfId: string | null, bankId: string): ServiceInput {
  const out: ServiceInput = {
    prefix: String(input.prefix ?? "").trim().toUpperCase(),
    name: cleanL(input.name),
    department: cleanL(input.department),
    description: cleanL(input.description),
    fee: Number(input.fee),
    processingDays: Number(input.processingDays),
    avgMinutes: Number(input.avgMinutes),
    gold: input.gold === true,
  };
  const others = loadServices().filter((x) => x.id !== selfId && x.bankId === bankId); // names and prefixes are unique within a bank
  if (out.name.en.length < 3) throw new ApiError(422, "err.svc_name_required", { field: "name" });
  if (others.some((x) => x.name.en.toLowerCase() === out.name.en.toLowerCase()))
    throw new ApiError(409, "err.svc_name_taken", { field: "name" });
  if (out.department.en.length < 3) throw new ApiError(422, "err.svc_dept_required", { field: "department" });
  if (out.description.en.length < 10) throw new ApiError(422, "err.svc_desc_required", { field: "description" });
  if (!/^[A-Z]{1,2}$/.test(out.prefix)) throw new ApiError(422, "err.svc_prefix_invalid", { field: "prefix" });
  if (others.some((x) => x.prefix === out.prefix))
    throw new ApiError(409, "err.svc_prefix_taken", { field: "prefix", p: out.prefix });
  if (!isInt(out.fee, 0, 100000)) throw new ApiError(422, "err.svc_fee_invalid", { field: "fee" });
  if (!isInt(out.processingDays, 1, 365)) throw new ApiError(422, "err.svc_days_invalid", { field: "processingDays" });
  if (!isInt(out.avgMinutes, 1, 120)) throw new ApiError(422, "err.svc_minutes_invalid", { field: "avgMinutes" });
  return out;
}

const FILE_KINDS = ["pdf", "jpg", "png"] as const;
const AI_KIND_LIST: string[] = AI_KINDS;
const SIZES = [1, 2, 5, 10, 20];
const safeId = (x: unknown) => typeof x === "string" && /^[a-zA-Z0-9-]{1,64}$/.test(x);

/** Check and tidy a document list before publishing. Errors name the row (n = 1-based). */
function cleanDocs(docs: RequiredDoc[]): RequiredDoc[] {
  if (!Array.isArray(docs)) throw new ApiError(422, "err.doc_invalid");
  if (docs.length > 30) throw new ApiError(422, "err.doc_too_many");
  const ids = new Set<string>();
  const names = new Set<string>();
  const out = docs.map((d, i): RequiredDoc => {
    const n = i + 1;
    const name = cleanL(d.name);
    if (name.en.length < 2) throw new ApiError(422, "err.doc_name_required", { n });
    const key = name.en.toLowerCase();
    if (names.has(key)) throw new ApiError(422, "err.doc_duplicate", { name: name.en });
    names.add(key);
    const types = FILE_KINDS.filter((k) => d.types?.includes(k));
    if (types.length === 0) throw new ApiError(422, "err.doc_types_required", { n });
    if (!SIZES.includes(Number(d.maxMb))) throw new ApiError(422, "err.doc_size_invalid", { n });
    let id = safeId(d.id) ? d.id : "doc-" + uid().slice(0, 8);
    while (ids.has(id)) id = "doc-" + uid().slice(0, 8);
    ids.add(id);
    const doc: RequiredDoc = {
      id,
      name,
      instructions: cleanL(d.instructions),
      mandatory: !!d.mandatory,
      types: [...types],
      maxMb: Number(d.maxMb),
    };
    if (d.ai && AI_KIND_LIST.includes(d.ai.kind) && (d.ai.mode === "strict" || d.ai.mode === "advisory"))
      doc.ai = { kind: d.ai.kind, mode: d.ai.mode, ...(d.ai.checkName === false ? { checkName: false } : {}) };
    if (d.group) {
      const label = cleanL(d.group.label);
      if (!safeId(d.group.id)) throw new ApiError(422, "err.doc_invalid");
      if (label.en.length < 2) throw new ApiError(422, "err.group_label_required", { n });
      doc.group = { id: d.group.id, label };
    }
    return doc;
  });
  // "Any one of" groups need at least 2 choices, one label and one mandatory setting.
  const groups = new Map<string, RequiredDoc[]>();
  for (const d of out) if (d.group) groups.set(d.group.id, [...(groups.get(d.group.id) ?? []), d]);
  for (const members of groups.values()) {
    const name = members[0].group!.label.en;
    if (members.length < 2) throw new ApiError(422, "err.group_too_small", { name });
    if (members.some((m) => m.mandatory !== members[0].mandatory)) throw new ApiError(422, "err.group_mixed", { name });
    const label = JSON.stringify(members[0].group!.label);
    if (members.some((m) => JSON.stringify(m.group!.label) !== label)) throw new ApiError(422, "err.group_mixed", { name });
  }
  return out;
}

const saveServices = (list: Service[]) => write(K.services, list);
function findServiceIn(list: Service[], id: string): Service {
  const svc = list.find((x) => x.id === id);
  if (!svc) throw new ApiError(404, "err.service_not_found");
  return svc;
}

// ---------- services: admin functions ----------
// A bank admin manages only their own bank's services. The platform super-admin manages every bank.
const SVC_ROLES: StaffRole[] = ["admin", "superadmin"];
const canSeeBank = (me: User, bankId: string) => me.role === "superadmin" || me.bankId === bankId;
function myService(list: Service[], id: string, me: User): Service {
  const svc = findServiceIn(list, id);
  if (!canSeeBank(me, svc.bankId)) throw new ApiError(404, "err.service_not_found"); // another bank's service looks missing
  return svc;
}

export async function adminListServices(): Promise<AdminServiceRow[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const all = loadBookings();
  return loadServices()
    .filter((s) => canSeeBank(me, s.bankId))
    .map((s) => ({
      ...s,
      activeBookings: all.filter((b) => b.serviceId === s.id && b.status === "booked").length,
      totalBookings: all.filter((b) => b.serviceId === s.id).length,
    }))
    .sort((a, b) => a.bankId.localeCompare(b.bankId) || a.name.en.localeCompare(b.name.en));
}

export async function adminGetService(id: string): Promise<Service> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  return myService(loadServices(), id, me);
}

/** Service categories already used (in this bank, for a bank admin). */
export async function getDepartments(): Promise<L[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const seen = new Map<string, L>();
  for (const s of loadServices()) if (canSeeBank(me, s.bankId) && !seen.has(s.department.en)) seen.set(s.department.en, s.department);
  return [...seen.values()].sort((a, b) => a.en.localeCompare(b.en));
}

/** A bank admin creates services for their own bank; the super-admin must say which bank. */
export async function createService(input: ServiceInput, bankIdRaw?: string): Promise<Service> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const bankId = me.role === "superadmin" ? String(bankIdRaw ?? "") : me.bankId!;
  if (!loadBanks().some((b) => b.id === bankId)) throw new ApiError(422, "err.bank_required", { field: "bank" });
  const clean = cleanServiceInput(input, null, bankId);
  const slug = clean.name.en.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "service";
  const svc: Service = {
    id: bankId + "-" + slug + "-" + uid().slice(0, 6),
    bankId,
    ...clean,
    active: false, // a new service starts as a draft; customers cannot see it until it is activated
    documents: [],
    docVersion: 0, // 0 = no document list published yet
    updatedAt: Date.now(),
    updatedBy: me.name,
  };
  saveServices([...loadServices(), svc]);
  audit(actorOf(me), "service.create", { targetId: svc.id, targetName: svc.name, bankId, detail: { prefix: svc.prefix } });
  return svc;
}

export async function updateServiceDetails(id: string, input: ServiceInput): Promise<Service> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const list = loadServices();
  const svc = myService(list, id, me);
  const clean = cleanServiceInput(input, id, svc.bankId);
  const fields = (Object.keys(clean) as (keyof ServiceInput)[]).filter(
    (k) => JSON.stringify(clean[k]) !== JSON.stringify(svc[k]),
  );
  if (fields.length === 0) return svc;
  Object.assign(svc, clean, { updatedAt: Date.now(), updatedBy: me.name });
  saveServices(list);
  audit(actorOf(me), "service.update", { targetId: svc.id, targetName: svc.name, bankId: svc.bankId, detail: { fields: fields.join(", ") } });
  return svc;
}

/**
 * Publish a new required-document list. `baseVersion` is the version the admin
 * started editing from; if someone else published in the meantime, this is
 * refused (409) instead of silently overwriting their work.
 * Applications submitted earlier keep the list they were submitted with.
 */
export async function updateServiceDocuments(id: string, docs: RequiredDoc[], baseVersion: number): Promise<Service> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const list = loadServices();
  const svc = myService(list, id, me);
  if (baseVersion !== svc.docVersion) throw new ApiError(409, "err.version_conflict", { v: svc.docVersion });
  const clean = cleanDocs(docs);
  if (JSON.stringify(clean) === JSON.stringify(svc.documents) && svc.docVersion > 0) return svc; // nothing changed
  const before = new Map(svc.documents.map((d) => [d.id, d]));
  const after = new Map(clean.map((d) => [d.id, d]));
  const added = clean.filter((d) => !before.has(d.id)).map((d) => d.name.en);
  const removed = svc.documents.filter((d) => !after.has(d.id)).map((d) => d.name.en);
  const changed = clean.filter((d) => before.has(d.id) && JSON.stringify(before.get(d.id)) !== JSON.stringify(d)).length;
  const from = svc.docVersion;
  svc.documents = clean;
  svc.docVersion = from + 1;
  svc.updatedAt = Date.now();
  svc.updatedBy = me.name;
  saveServices(list);
  const detail: Record<string, string | number> = { from, to: svc.docVersion, count: clean.length };
  if (added.length) detail.added = added.join(", ");
  if (removed.length) detail.removed = removed.join(", ");
  if (changed) detail.changed = changed;
  audit(actorOf(me), "service.docs", { targetId: svc.id, targetName: svc.name, bankId: svc.bankId, detail });
  return svc;
}

export async function setServiceActive(id: string, active: boolean): Promise<Service> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const list = loadServices();
  const svc = myService(list, id, me);
  if (svc.active === active) return svc;
  if (active && svc.docVersion < 1) throw new ApiError(409, "err.svc_no_docs");
  svc.active = active;
  svc.updatedAt = Date.now();
  svc.updatedBy = me.name;
  saveServices(list);
  const kept = loadBookings().filter((b) => b.serviceId === id && b.status === "booked").length;
  audit(actorOf(me), active ? "service.activate" : "service.deactivate", {
    targetId: svc.id,
    targetName: svc.name,
    bankId: svc.bankId,
    detail: active ? {} : { bookingsKept: kept },
  });
  return svc;
}

export async function deleteService(id: string): Promise<void> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const list = loadServices();
  const svc = myService(list, id, me);
  // Records that point at a service must stay readable, so a used service can only be deactivated.
  if (loadBookings().some((b) => b.serviceId === id) || loadApps().some((a) => a.serviceId === id))
    throw new ApiError(409, "err.service_in_use");
  saveServices(list.filter((x) => x.id !== id));
  audit(actorOf(me), "service.delete", { targetId: svc.id, targetName: svc.name, bankId: svc.bankId, detail: { prefix: svc.prefix } });
}

/** Super-admin: everything. Bank admin: their bank. Manager: their branch. */
const visibleAudit = (me: User) =>
  read<AuditEntry[]>(K.audit, []).filter((e) => me.role === "superadmin" || (me.role === "admin" ? e.bankId === me.bankId : e.branchId === me.branchId));

export async function listAuditLog(filter: { q?: string; action?: string } = {}): Promise<AuditEntry[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["superadmin", "admin", "manager"]);
  const q = (filter.q ?? "").trim().toLowerCase();
  return visibleAudit(me)
    .filter((e) => !filter.action || e.action.startsWith(filter.action))
    .filter(
      (e) =>
        !q ||
        [e.actorName, e.actorEmail, e.targetName?.en ?? "", ...Object.values(e.detail ?? {}).map(String)].some((v) =>
          v.toLowerCase().includes(q),
        ),
    );
}

// ---------- banks and branches (platform super-admin; bank admins for their own branches) ----------
export interface BankRow extends Bank {
  branches: (Branch & { staff: number })[];
  services: number;
}

export async function adminListBanks(): Promise<BankRow[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const staff = read<StoredUser[]>(K.staffUsers, []);
  const services = loadServices();
  return loadBanks()
    .filter((b) => canSeeBank(me, b.id))
    .map((b) => ({
      ...b,
      services: services.filter((s) => s.bankId === b.id).length,
      branches: loadBranches()
        .filter((br) => br.bankId === b.id)
        .map((br) => ({ ...br, staff: staff.filter((u) => u.branchId === br.id && !u.disabled).length })),
    }));
}

export async function setBankActive(id: string, active: boolean): Promise<Bank> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["superadmin"]);
  const list = loadBanks();
  const b = list.find((x) => x.id === id);
  if (!b) throw new ApiError(404, "err.bank_not_found");
  if (b.active === active) return b;
  b.active = active;
  write(K.banks, list);
  audit(actorOf(me), active ? "bank.activate" : "bank.deactivate", { targetId: b.id, targetName: b.name, bankId: b.id });
  return b;
}

/** The bank's lending rate per gram of 22 carat gold. Bank admin (own bank) or super-admin. */
export async function setGoldRate(bankId: string, perGramRaw: number): Promise<Bank> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["admin", "superadmin"]);
  if (me.role !== "superadmin" && me.bankId !== bankId) throw new ApiError(404, "err.bank_not_found");
  const banks = loadBanks();
  const b = banks.find((x) => x.id === bankId);
  if (!b) throw new ApiError(404, "err.bank_not_found");
  const perGram = Number(perGramRaw);
  if (!isInt(perGram, 1000, 100000)) throw new ApiError(422, "err.gold_rate_invalid", { field: "rate" });
  const old = b.goldRate?.perGram ?? 0;
  b.goldRate = { perGram, at: Date.now(), by: me.name };
  write(K.banks, banks);
  audit(actorOf(me), "bank.gold_rate", { targetId: b.id, targetName: b.name, bankId: b.id, detail: { from: old, to: perGram } });
  return b;
}

/** Turn one of a bank's features on or off. Bank admin (own bank) or super-admin. */
export async function setBankFeature(bankId: string, key: FeatureKey, on: boolean): Promise<Bank> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const banks = loadBanks();
  const b = banks.find((x) => x.id === bankId);
  if (!b || !canSeeBank(me, bankId)) throw new ApiError(404, "err.bank_not_found");
  if (!FEATURE_KEYS.includes(key)) throw new ApiError(422, "err.feature_invalid");
  if ((b.features?.[key] !== false) === on) return b;
  b.features = { ...(b.features ?? {}), [key]: on };
  write(K.banks, banks);
  audit(actorOf(me), "bank.feature", { targetId: b.id, targetName: b.name, bankId: b.id, detail: { feature: key, to: on ? "on" : "off" } });
  return b;
}

function myBranch(list: Branch[], id: string, me: User): Branch {
  const br = list.find((x) => x.id === id);
  if (!br || !canSeeBank(me, br.bankId)) throw new ApiError(404, "err.branch_invalid");
  return br;
}
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Opening hours, break, slot length and weekly closed days of a branch. Existing bookings are kept. */
export async function updateBranchHours(
  id: string,
  input: { open: string; close: string; breakFrom: string; breakTo: string; slotMinutes: number; closedDays: number[] },
): Promise<Branch> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const list = loadBranches();
  const br = myBranch(list, id, me);
  const { open, close } = input;
  const breakFrom = input.breakFrom || "";
  const breakTo = input.breakTo || "";
  if (!HM.test(open) || !HM.test(close) || mins(close) - mins(open) < 60) throw new ApiError(422, "err.hours_range", { field: "close" });
  if ((breakFrom || breakTo) && !(HM.test(breakFrom) && HM.test(breakTo) && mins(breakFrom) >= mins(open) && mins(breakTo) <= mins(close) && mins(breakTo) > mins(breakFrom)))
    throw new ApiError(422, "err.hours_break", { field: "break" });
  if (![10, 15, 20, 30].includes(input.slotMinutes)) throw new ApiError(422, "err.hours_slot", { field: "slot" });
  const closedDays = [...new Set((input.closedDays ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (closedDays.length > 6) throw new ApiError(422, "err.hours_days", { field: "days" });
  const next: BranchHours = { open, close, breakFrom, breakTo, slotMinutes: input.slotMinutes, closedDays, holidays: hoursOf(br).holidays };
  if (slotTimes({ ...br, hours: next }).length === 0) throw new ApiError(422, "err.hours_range", { field: "close" });
  br.hours = next;
  write(K.branches, list);
  audit(actorOf(me), "branch.hours", { targetId: br.id, targetName: br.name, bankId: br.bankId, branchId: br.id, detail: { open, close, slot: input.slotMinutes, closed: closedDays.join(",") || "-" } });
  return br;
}

/**
 * Close a branch for one day. Tokens already booked for that day are cancelled and each customer is told,
 * so nobody travels to a closed branch. Returns how many were cancelled.
 */
export async function addHoliday(id: string, date: string, nameRaw: string): Promise<{ branch: Branch; cancelled: number }> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const list = loadBranches();
  const br = myBranch(list, id, me);
  const name = String(nameRaw ?? "").trim().slice(0, 60);
  const today = localDate(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date)) || date < today) throw new ApiError(422, "err.holiday_date", { field: "date" });
  if (name.length < 2) throw new ApiError(422, "err.holiday_name", { field: "name" });
  const h = hoursOf(br);
  if (h.holidays.some((x) => x.date === date)) throw new ApiError(409, "err.holiday_exists", { field: "date" });
  br.hours = { ...h, holidays: [...h.holidays.filter((x) => x.date >= today), { date, name }].sort((a, b) => a.date.localeCompare(b.date)) };
  write(K.branches, list);
  const all = loadBookings();
  const hit = all.filter((b) => b.status === "booked" && b.branchId === br.id && b.date === date);
  for (const b of hit) {
    b.status = "cancelled";
    notify(b.userId, {
      en: `Your token ${b.number} on ${date} is cancelled: ${br.name.en} branch is closed that day (${name}). Please book another day.`,
      hi: `${date} का आपका टोकन ${b.number} रद्द हुआ: ${br.name.hi || br.name.en} शाखा उस दिन बंद है (${name})। कृपया दूसरा दिन बुक करें।`,
      kn: `${date} ರ ನಿಮ್ಮ ಟೋಕನ್ ${b.number} ರದ್ದಾಗಿದೆ: ${br.name.kn || br.name.en} ಶಾಖೆ ಆ ದಿನ ಮುಚ್ಚಿರುತ್ತದೆ (${name}). ದಯವಿಟ್ಟು ಬೇರೆ ದಿನ ಬುಕ್ ಮಾಡಿ.`,
    });
  }
  if (hit.length) write(K.bookings, all);
  audit(actorOf(me), "branch.holiday_add", { targetId: br.id, targetName: br.name, bankId: br.bankId, branchId: br.id, detail: { date, name, cancelled: hit.length } });
  return { branch: br, cancelled: hit.length };
}

export async function removeHoliday(id: string, date: string): Promise<Branch> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const list = loadBranches();
  const br = myBranch(list, id, me);
  const h = hoursOf(br);
  if (!h.holidays.some((x) => x.date === date)) return br;
  br.hours = { ...h, holidays: h.holidays.filter((x) => x.date !== date) };
  write(K.branches, list);
  audit(actorOf(me), "branch.holiday_remove", { targetId: br.id, targetName: br.name, bankId: br.bankId, branchId: br.id, detail: { date } });
  return br;
}

export async function createBranch(bankIdRaw: string, input: { name: L; address: L; city?: L }): Promise<Branch> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const bankId = me.role === "superadmin" ? bankIdRaw : me.bankId!;
  if (!loadBanks().some((b) => b.id === bankId)) throw new ApiError(422, "err.bank_required", { field: "bank" });
  const name = cleanL(input.name);
  const address = cleanL(input.address);
  if (name.en.length < 3) throw new ApiError(422, "err.branch_name", { field: "name" });
  if (address.en.length < 5) throw new ApiError(422, "err.branch_address", { field: "address" });
  const list = loadBranches();
  if (list.some((x) => x.bankId === bankId && x.name.en.toLowerCase() === name.en.toLowerCase()))
    throw new ApiError(409, "err.branch_exists", { field: "name" });
  const city = cleanL(input.city ?? { en: "", hi: "", kn: "" });
  const br: Branch = { id: bankId + "-" + uid().slice(0, 6), bankId, name, address, city, active: true };
  write(K.branches, [...list, br]);
  audit(actorOf(me), "branch.create", { targetId: br.id, targetName: br.name, bankId, branchId: br.id });
  return br;
}

export async function setBranchActive(id: string, active: boolean): Promise<Branch> {
  await delay();
  await ensureSeed();
  const me = requireStaff(SVC_ROLES);
  const list = loadBranches();
  const br = list.find((x) => x.id === id);
  if (!br || !canSeeBank(me, br.bankId)) throw new ApiError(404, "err.branch_invalid");
  if (br.active === active) return br;
  br.active = active;
  write(K.branches, list);
  audit(actorOf(me), active ? "branch.activate" : "branch.deactivate", { targetId: br.id, targetName: br.name, bankId: br.bankId, branchId: br.id });
  return br;
}

// =====================================================================
// APPLICATIONS
// =====================================================================

const FINAL: AppStatus[] = ["approved", "rejected", "withdrawn"];
const loadApps = () => read<Application[]>(K.apps, []);
const saveApps = (list: Application[]) => write(K.apps, list);
const fileKey = (appId: string, docId: string) => `${appId}/${docId}`;

/** What a citizen is allowed to see: no reviewer identity, no internal recommendation or notes. */
function forCitizen(a: Application): Application {
  const { reviewer: _r, recommendation: _rec, ...rest } = a;
  const out = structuredClone(rest) as Application;
  out.history = out.history.filter((h) => !h.internal);
  for (const c of Object.values(out.checks)) delete c.by;
  if (out.decision) out.decision = { ...out.decision, by: { id: "", name: "" } };
  if (out.appraisal) delete out.appraisal.by;
  if (!feat(out.bankId, "aiCheck")) out.documents = noAi(out.documents);
  return out;
}

function ownApp(list: Application[], id: string, me: User): Application {
  const a = list.find((x) => x.id === id);
  // Someone else's application looks exactly like a missing one.
  if (!a || a.userId !== me.id) throw new ApiError(404, "err.app_not_found");
  return a;
}

/** Documents the citizen may change right now. */
function canChangeDoc(a: Application, docId: string): boolean {
  if (a.status === "draft") return true;
  // Sent back: the citizen may change what the clerk did not verify (the rejected ones, until resubmitting).
  return a.status === "action_required" && !!a.files[docId] && a.checks[docId]?.status !== "verified";
}

/**
 * A draft always follows the admin's latest published list. Uploads that no longer fit
 * (document removed, type/size no longer allowed) are dropped and listed in a notice.
 * Submitted applications are never touched: they keep the list they were submitted with.
 */
async function refreshDraft(a: Application): Promise<boolean> {
  if (a.status !== "draft") return false;
  const svc = loadServices().find((x) => x.id === a.serviceId);
  if (!svc || svc.docVersion === a.docVersion) return false;
  const removed: string[] = [];
  const kept: Record<string, UploadedFile> = {};
  const usedGroups = new Set<string>();
  for (const f of Object.values(a.files)) {
    const d = svc.documents.find((x) => x.id === f.docId);
    const gid = d?.group?.id;
    const fits = d && d.types.includes(f.kind) && f.size <= d.maxMb * 1024 * 1024 && !(gid && usedGroups.has(gid));
    if (fits) {
      kept[f.docId] = f;
      if (gid) usedGroups.add(gid);
    } else {
      removed.push(a.documents.find((x) => x.id === f.docId)?.name.en ?? f.name);
      await files.deleteFile(fileKey(a.id, f.docId)).catch(() => {});
    }
  }
  a.documents = svc.documents;
  a.docVersion = svc.docVersion;
  a.serviceName = svc.name;
  a.files = kept;
  a.listNotice = { at: Date.now(), removed };
  a.updatedAt = Date.now();
  return true;
}

async function refreshAll(list: Application[]) {
  let changed = false;
  for (const a of list) if (await refreshDraft(a)) changed = true;
  if (changed) saveApps(list);
}

/** Start (or reopen) a draft at the branch that will handle it. One open application per service. */
export async function startApplication(serviceId: string, branchId: string): Promise<Application> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  await refreshAll(list);
  const open = list.find((a) => a.userId === me.id && a.serviceId === serviceId && !FINAL.includes(a.status));
  if (open?.status === "draft") return forCitizen(open);
  if (open) throw new ApiError(409, "err.app_active", { number: open.number ?? "" });
  const svc = activeService(serviceId);
  needFeature(svc.bankId, "apply");
  const br = branchFor(svc, branchId);
  const now = Date.now();
  const a: Application = {
    id: uid(),
    number: null,
    userId: me.id,
    serviceId: svc.id,
    serviceName: svc.name,
    prefix: svc.prefix,
    bankId: svc.bankId,
    branchId: br.id,
    bankName: nameOf(loadBanks(), svc.bankId),
    branchName: br.name,
    docVersion: svc.docVersion,
    documents: svc.documents,
    form: { ...EMPTY_FORM, fullName: me.name },
    files: {},
    checks: {},
    status: "draft",
    createdAt: now,
    updatedAt: now,
    submittedAt: null,
    history: [{ at: now, status: "draft", by: "citizen" }],
    ...(svc.gold ? { gold: [] } : {}),
  };
  saveApps([...list, a]);
  return forCitizen(a);
}

export async function listMyApplications(): Promise<Application[]> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  await refreshAll(list);
  return list
    .filter((a) => a.userId === me.id)
    .sort((x, y) => y.updatedAt - x.updatedAt)
    .map(forCitizen);
}

export async function getApplication(id: string): Promise<Application> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  if (await refreshDraft(a)) saveApps(list);
  return forCitizen(a);
}

const cleanForm = (f: Partial<ApplicantForm>): ApplicantForm => {
  const out = { ...EMPTY_FORM };
  for (const k of Object.keys(EMPTY_FORM) as (keyof ApplicantForm)[]) {
    const v = String(f?.[k] ?? "").slice(0, 300);
    (out as Record<string, string>)[k] = v;
  }
  if (!["", "male", "female", "other"].includes(out.gender)) out.gender = "";
  return out;
};

export async function saveApplicationForm(id: string, form: ApplicantForm): Promise<Application> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  if (a.status !== "draft") throw new ApiError(409, "err.app_locked");
  a.form = cleanForm(form);
  a.updatedAt = Date.now();
  saveApps(list);
  return forCitizen(a);
}

/** Tidy a declared gold list from the browser. Shape problems are fixed here; rule problems are reported by checkItems. */
function cleanGold(raw: unknown): GoldItem[] {
  if (!Array.isArray(raw)) throw new ApiError(422, "err.gold_items_required");
  return raw.slice(0, 21).map((x: Partial<GoldItem>) => ({
    id: typeof x?.id === "string" && /^[a-zA-Z0-9-]{1,40}$/.test(x.id) ? x.id : uid(),
    type: x?.type === "coin" ? "coin" : "ornament",
    description: String(x?.description ?? "").trim().slice(0, 80),
    pieces: Number(x?.pieces),
    grams: Math.round(Number(x?.grams) * 10) / 10,
    karat: Number(x?.karat) as Karat,
  }));
}
function goldProblem(items: GoldItem[]): never | void {
  const p = checkItems(items)[0];
  if (p) throw new ApiError(422, p.key, { field: "gold", ...(p.vars ?? {}) });
}

/** Gold loans: save the list of gold the customer will bring (draft only). */
export async function saveGoldItems(id: string, itemsRaw: GoldItem[]): Promise<Application> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  if (!a.gold) throw new ApiError(422, "err.not_gold");
  if (a.status !== "draft") throw new ApiError(409, "err.app_locked");
  const items = cleanGold(itemsRaw);
  if (items.length) goldProblem(items); // an empty list may be saved while they are still filling it in
  a.gold = items;
  a.updatedAt = Date.now();
  saveApps(list);
  return forCitizen(a);
}

/** Today's lending rate of a bank, for the customer's estimate. */
export async function getGoldRate(bankId: string): Promise<Bank["goldRate"] | null> {
  await ensureSeed();
  return loadBanks().find((b) => b.id === bankId && b.active)?.goldRate ?? null;
}

const MAGIC: Record<"pdf" | "jpg" | "png", number[]> = {
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
  jpg: [0xff, 0xd8, 0xff],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};
const MIME = { pdf: "application/pdf", jpg: "image/jpeg", png: "image/png" } as const;

/** Apply the bank's AI rule for this document. Returns the result to store, or throws. */
function checkAi(doc: RequiredDoc, ai: AiResult | undefined): AiResult | undefined {
  if (!doc.ai) return undefined;
  if (!ai || ai.expected !== doc.ai.kind) {
    if (doc.ai.mode === "strict") throw new ApiError(422, "err.ai_missing");
    return undefined;
  }
  const clean: AiResult = {
    expected: ai.expected,
    verdict: ai.verdict,
    detected: ai.detected,
    ...(ai.number ? { number: String(ai.number).slice(0, 20) } : {}),
    ...(doc.ai.checkName === false ? {} : ai.nameMatch !== undefined ? { nameMatch: ai.nameMatch } : {}),
    findings: (ai.findings ?? []).filter((f) => typeof f === "string" && f.startsWith("ai.f.")).slice(0, 8),
    engine: ai.engine,
    ms: Number(ai.ms) || 0,
    checkedAt: Number(ai.checkedAt) || Date.now(),
    ...(ai.masked === true ? { masked: true } : {}),
  };
  if (doc.ai.mode === "strict" && clean.verdict === "mismatch")
    throw new ApiError(422, "err.ai_mismatch", { expected: clean.expected, detected: clean.detected });
  if (doc.ai.mode === "strict" && clean.verdict === "unreadable") throw new ApiError(422, "err.ai_unreadable", { expected: clean.expected });
  return clean;
}

/** Read the file, reporting real progress where the browser supports it. */
function readFile(file: Blob, onProgress?: (pct: number) => void): Promise<ArrayBuffer> {
  if (typeof FileReader === "undefined" || !onProgress) return file.arrayBuffer();
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 90));
    r.onload = () => res(r.result as ArrayBuffer);
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(file);
  });
}

/**
 * Upload one document. `ai` is the on-device AI check result (see docAi.ts). For a document the
 * bank marked "strict", a wrong document (e.g. Aadhaar in the PAN slot) or one where the expected
 * document could not be read is refused. "advisory" results are kept for the clerk.
 * With a real backend, the server must run the same check itself instead of trusting the browser.
 */
export async function uploadDocument(
  id: string,
  docId: string,
  file: File,
  onProgress?: (pct: number) => void,
  ai?: AiResult,
): Promise<Application> {
  await ensureSeed();
  const me = requireUser(["customer"]);
  let list = loadApps();
  let a = ownApp(list, id, me);
  if (await refreshDraft(a)) saveApps(list);
  // The customer must have agreed to the privacy notice before the first document.
  if (!hasConsent(me.id)) throw new ApiError(428, "err.consent_needed");
  const doc = a.documents.find((d) => d.id === docId);
  if (!doc) throw new ApiError(404, "err.doc_not_found");
  if (!canChangeDoc(a, docId)) throw new ApiError(409, "err.app_locked");
  // "Any one of": only one document per group.
  if (doc.group) {
    const other = a.documents.find((d) => d.group?.id === doc.group!.id && d.id !== docId && a.files[d.id]);
    if (other) throw new ApiError(409, "err.group_has_file", { name: other.name.en });
  }
  const types = doc.types.map((x) => x.toUpperCase()).join(", ");
  const kind = kindFromName(file.name);
  if (!kind || !doc.types.includes(kind)) throw new ApiError(422, "err.file_type", { types });
  if (file.size === 0) throw new ApiError(422, "err.file_empty");
  if (file.size > doc.maxMb * 1024 * 1024) throw new ApiError(422, "err.file_too_big", { mb: doc.maxMb });
  const data = await readFile(file, onProgress);
  const head = new Uint8Array(data.slice(0, 8));
  if (!MAGIC[kind].every((b, i) => head[i] === b)) throw new ApiError(422, "err.file_corrupt", { kind: kind.toUpperCase() });
  // Only a real file of an allowed type gets as far as the document check.
  // The bank can switch the document check off; files then go to the clerk unchecked.
  const aiResult = feat(a.bankId, "aiCheck") ? checkAi(doc, ai) : undefined;
  // Aadhaar: the device hides the first 8 digits before upload; a file that says it was not hidden is refused.
  if (doc.ai?.kind === "aadhaar" && ai?.masked !== true) throw new ApiError(422, "err.aadhaar_unmasked");
  // Stage 18: an Aadhaar card found in any other slot (e.g. as address proof) must be masked too.
  if (ai?.detected === "aadhaar" && ai.masked !== true) throw new ApiError(422, "err.aadhaar_unmasked");
  try {
    await files.putFile(fileKey(a.id, docId), { type: MIME[kind], data });
  } catch {
    throw new ApiError(507, "err.storage_full");
  }
  onProgress?.(100);
  // Re-read: another tab may have changed the application while the file was being read.
  list = loadApps();
  a = ownApp(list, id, me);
  a.files[docId] = {
    docId,
    name: file.name.slice(0, 120),
    size: file.size,
    mime: MIME[kind],
    kind,
    uploadedAt: Date.now(),
    rotation: 0,
    ...(aiResult ? { ai: aiResult } : {}),
  };
  if (a.status === "action_required") a.checks[docId] = { status: "pending" };
  a.updatedAt = Date.now();
  saveApps(list);
  return forCitizen(a);
}

export async function removeDocument(id: string, docId: string): Promise<Application> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  if (!a.files[docId]) throw new ApiError(404, "err.doc_not_found");
  if (!canChangeDoc(a, docId)) throw new ApiError(409, "err.app_locked");
  await files.deleteFile(fileKey(a.id, docId));
  delete a.files[docId];
  a.updatedAt = Date.now();
  saveApps(list);
  return forCitizen(a);
}

export async function setDocumentRotation(id: string, docId: string, deg: number): Promise<Application> {
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  const f = a.files[docId];
  if (!f || f.kind === "pdf") throw new ApiError(404, "err.doc_not_found");
  if (!canChangeDoc(a, docId)) throw new ApiError(409, "err.app_locked");
  f.rotation = (((Math.round(deg / 90) * 90) % 360) + 360) % 360 as UploadedFile["rotation"];
  a.updatedAt = Date.now();
  saveApps(list);
  return forCitizen(a);
}

export async function getDocumentFile(id: string, docId: string): Promise<Blob> {
  await ensureSeed();
  const me = requireUser(["customer"]);
  const a = ownApp(loadApps(), id, me);
  if (!a.files[docId]) throw new ApiError(404, "err.doc_not_found");
  if (a.files[docId].blocked) throw new ApiError(410, "err.file_blocked");
  const b = await files.getFile(fileKey(a.id, docId));
  if (!b) throw new ApiError(404, "err.file_missing");
  return new Blob([b.data], { type: b.type });
}

export async function submitApplication(id: string, form: ApplicantForm, declared: boolean): Promise<Application> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  if (a.status !== "draft") throw new ApiError(409, "err.app_locked");
  await refreshDraft(a);
  const clean = cleanForm(form);
  a.form = clean;
  a.updatedAt = Date.now();
  saveApps(list); // keep what they typed even if submission is refused below
  const errs = checkApplicantForm(clean);
  const first = Object.keys(errs)[0] as keyof ApplicantForm | undefined;
  if (first) throw new ApiError(422, errs[first]!, { field: first });
  activeService(a.serviceId); // the office may have deactivated it meanwhile
  if (a.gold) goldProblem(a.gold);
  const p = uploadProgress(a.documents, a.files);
  if (!p.ready) throw new ApiError(422, "err.docs_missing", { n: p.mandatory - p.mandatoryDone });
  for (const docId of Object.keys(a.files))
    if (!(await files.hasFile(fileKey(a.id, docId)))) throw new ApiError(422, "err.file_missing");
  if (!declared) throw new ApiError(422, "err.declaration");
  const now = Date.now();
  const seq = read<number>(K.appSeq, 0) + 1;
  write(K.appSeq, seq);
  a.number = `QT-${new Date(now).getFullYear()}-${String(seq).padStart(6, "0")}`;
  a.status = "submitted";
  a.submittedAt = now;
  a.updatedAt = now;
  a.checks = Object.fromEntries(Object.keys(a.files).map((d) => [d, { status: "pending" as const }]));
  delete a.listNotice;
  a.history.push({ at: now, status: "submitted", by: "citizen" });
  saveApps(list);
  audit(actorOf(me), "app.submit", { targetId: a.id, targetName: a.serviceName, bankId: a.bankId, branchId: a.branchId, detail: { number: a.number } });
  return forCitizen(a);
}

export async function withdrawApplication(id: string): Promise<Application> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  if (a.status !== "submitted") throw new ApiError(409, "err.app_cannot_withdraw");
  a.status = "withdrawn";
  a.updatedAt = Date.now();
  a.history.push({ at: a.updatedAt, status: "withdrawn", by: "citizen" });
  saveApps(list);
  audit(actorOf(me), "app.withdraw", { targetId: a.id, targetName: a.serviceName, bankId: a.bankId, branchId: a.branchId, detail: { number: a.number ?? "" } });
  return forCitizen(a);
}

export async function discardDraft(id: string): Promise<void> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  if (a.status !== "draft") throw new ApiError(409, "err.app_locked");
  await files.deletePrefix(a.id + "/");
  saveApps(list.filter((x) => x.id !== id));
}

export async function trackApplication(numberRaw: string, phoneRaw: string): Promise<TrackInfo> {
  await delay();
  await ensureSeed();
  const number = numberRaw.trim().toUpperCase();
  const phone = phoneRaw.trim();
  if (!/^QT-\d{4}-\d{6}$/.test(number)) throw new ApiError(422, "err.track_format");
  validatePhone(phone);
  const a = loadApps().find((x) => x.number === number);
  const owner = a && read<StoredUser[]>(K.users, []).find((u) => u.id === a.userId);
  // Same answer for "no such number" and "wrong mobile", so numbers cannot be probed.
  if (!a || !owner || owner.phone !== phone) throw new ApiError(404, "err.track_not_found");
  return {
    number,
    serviceName: a.serviceName,
    bankName: a.bankName,
    branchName: a.branchName,
    status: a.status,
    submittedAt: a.submittedAt ?? a.createdAt,
    history: a.history.filter((h) => !h.internal).map(({ at, status, by, resubmitted }) => ({ at, status, by, resubmitted })),
  };
}

export async function resubmitApplication(id: string): Promise<Application> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const list = loadApps();
  const a = ownApp(list, id, me);
  if (a.status !== "action_required") throw new ApiError(409, "err.app_locked");
  const left = Object.values(a.checks).filter((c) => c.status === "rejected").length;
  if (left) throw new ApiError(422, "err.rejected_left", { n: left });
  const now = Date.now();
  a.status = "submitted"; // back in the office queue; documents already verified stay verified
  delete a.reviewer;
  delete a.citizenMessage;
  a.updatedAt = now;
  a.history.push({ at: now, status: "submitted", by: "citizen", resubmitted: true });
  saveApps(list);
  audit(actorOf(me), "app.resubmit", { targetId: a.id, targetName: a.serviceName, bankId: a.bankId, branchId: a.branchId, detail: { number: a.number ?? "" } });
  return forCitizen(a);
}

// =====================================================================
// STAFF CONSOLE (#/staff): clerks and managers
// =====================================================================
//  ACCOUNTS
//  listStaff()                              -> StaffAccount[]          admin, manager
//  createStaff(input)                       -> StaffAccount            admin (clerk or manager), manager (clerk only)
//  setStaffActive(id, active)               -> StaffAccount            same rule; never yourself
//  resetStaffPassword(id, password)         -> void                    same rule
//  COUNTER
//  getQueue({serviceId?})                   -> QueueEntry[]            clerk, manager (today)
//  callNext({counter, serviceId?})          -> QueueEntry              clerk (one token per counter at a time)
//  finishToken(bookingId, "served"|"no_show") -> QueueEntry            clerk (only the clerk who called it)
//  REVIEW
//  listApplicationsForStaff({status?, q?})  -> StaffApplication[]      clerk, manager (oldest first)
//  getApplicationForStaff(id)               -> StaffApplication        clerk, manager
//  getStaffDocumentFile(id, docId)          -> Blob                    clerk, manager
//  startReview(id)                          -> StaffApplication        clerk (one reviewer at a time)
//  setDocCheck(id, docId, status, reason?)  -> StaffApplication        clerk, the reviewer only (reason required to reject)
//  sendBackToCitizen(id, message)           -> StaffApplication        reviewer; every document checked, at least one rejected
//  forwardToManager(id, rec, note)          -> StaffApplication        reviewer; every document checked; "approve" needs all verified
//  decideApplication(id, decision, note)    -> StaffApplication        manager; never their own review (reason required to reject)
//  returnToClerk(id, note)                  -> StaffApplication        manager
//  getStaffOverview()                       -> StaffOverview           manager, admin

const STAFF_PW_OK = (p: string) => p.length >= 8 && /\d/.test(p) && /[A-Za-z]/.test(p);

function toAccount(u: StoredUser): StaffAccount {
  return { ...toUser(u), disabled: !!u.disabled, locked: u.lockedUntil > Date.now(), createdAt: u.createdAt ?? 0 };
}

/**
 * Who manages whom:
 *  platform super-admin -> bank admins, managers and clerks of every bank
 *  bank admin           -> managers and clerks of their own bank
 *  branch manager       -> clerks of their own branch
 * Nobody manages a super-admin here, and nobody changes their own account.
 */
function canManage(me: User, target: { role: Role; bankId?: string; branchId?: string }) {
  if (target.role === "superadmin" || target.role === "customer") return false;
  if (me.role === "superadmin") return true;
  if (me.role === "admin") return (target.role === "clerk" || target.role === "manager") && target.bankId === me.bankId;
  return me.role === "manager" && target.role === "clerk" && target.branchId === me.branchId;
}
const MGMT: StaffRole[] = ["superadmin", "admin", "manager"];
/** Which accounts someone may see in the staff list. */
const canSeeStaff = (me: User, u: User) =>
  me.role === "superadmin" || (me.role === "admin" ? u.bankId === me.bankId : u.branchId === me.branchId);

export async function listStaff(): Promise<StaffAccount[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(MGMT);
  const order: Record<string, number> = { superadmin: 0, admin: 1, manager: 2, clerk: 3 };
  return read<StoredUser[]>(K.staffUsers, [])
    .filter((u) => canSeeStaff(me, u))
    .map(toAccount)
    .sort((a, b) => (a.bankId ?? "").localeCompare(b.bankId ?? "") || (a.branchId ?? "").localeCompare(b.branchId ?? "") || order[a.role] - order[b.role] || a.name.localeCompare(b.name));
}

export async function createStaff(input: {
  name: string;
  email: string;
  phone: string;
  role: StaffRole;
  password: string;
  bankId?: string;
  branchId?: string;
}): Promise<StaffAccount> {
  await delay();
  await ensureSeed();
  const me = requireStaff(MGMT);
  // Where the new account belongs: forced to your own bank / branch unless you are the super-admin.
  const bankId = me.role === "superadmin" ? input.bankId : me.bankId;
  const branchId = me.role === "manager" ? me.branchId : input.role === "admin" ? undefined : input.branchId;
  if (!bankId || !loadBanks().some((b) => b.id === bankId)) throw new ApiError(422, "err.bank_required", { field: "bank" });
  if (input.role !== "admin" && !loadBranches().some((br) => br.id === branchId && br.bankId === bankId))
    throw new ApiError(422, "err.branch_required", { field: "branch" });
  if (!canManage(me, { role: input.role, bankId, branchId })) throw new ApiError(403, "err.forbidden");
  const name = String(input.name ?? "").trim();
  if (name.length < 2) throw new ApiError(422, "err.name_required", { field: "name" });
  validateEmail(input.email);
  const email = normEmail(input.email);
  const phone = String(input.phone ?? "").trim();
  if (!/^\d{10}$/.test(phone)) throw new ApiError(422, "err.phone_invalid", { field: "phone" });
  if (!STAFF_PW_OK(input.password ?? "")) throw new ApiError(422, "err.staff_password", { field: "password" });
  const staff = read<StoredUser[]>(K.staffUsers, []);
  if (staff.some((x) => x.email === email)) throw new ApiError(409, "err.staff_exists", { field: "email" });
  const u: StoredUser = {
    id: "u-" + uid().slice(0, 10),
    name,
    email,
    phone,
    role: input.role,
    bankId,
    ...(input.role === "admin" ? {} : { branchId }),
    passwordHash: await hash(input.password),
    verified: true,
    failedLogins: 0,
    lockedUntil: 0,
    createdAt: Date.now(),
  };
  write(K.staffUsers, [...staff, u]);
  audit(actorOf(me), "staff.create", { targetId: u.id, bankId: u.bankId, branchId: u.branchId, detail: { name: u.name, email: u.email, role: u.role } });
  return toAccount(u);
}

function manageable(me: User, id: string) {
  const staff = read<StoredUser[]>(K.staffUsers, []);
  const u = staff.find((x) => x.id === id);
  if (!u) throw new ApiError(404, "err.staff_not_found");
  if (u.id === me.id) throw new ApiError(409, "err.self_change");
  if (!canManage(me, u)) throw new ApiError(403, "err.forbidden");
  return { staff, u };
}

export async function setStaffActive(id: string, active: boolean): Promise<StaffAccount> {
  await delay();
  await ensureSeed();
  const me = requireStaff(MGMT);
  const { staff, u } = manageable(me, id);
  if (!!u.disabled === !active) return toAccount(u);
  u.disabled = !active;
  write(K.staffUsers, staff);
  audit(actorOf(me), active ? "staff.enable" : "staff.disable", { targetId: u.id, bankId: u.bankId, branchId: u.branchId, detail: { name: u.name, email: u.email } });
  return toAccount(u);
}

export async function resetStaffPassword(id: string, password: string): Promise<void> {
  await delay();
  await ensureSeed();
  const me = requireStaff(MGMT);
  const { staff, u } = manageable(me, id);
  if (!STAFF_PW_OK(password ?? "")) throw new ApiError(422, "err.staff_password", { field: "password" });
  u.passwordHash = await hash(password);
  u.failedLogins = 0;
  u.lockedUntil = 0;
  write(K.staffUsers, staff);
  audit(actorOf(me), "staff.reset", { targetId: u.id, bankId: u.bankId, branchId: u.branchId, detail: { name: u.name, email: u.email } });
}

// ---------- counter queue ----------
function toEntry(b: Booking, users: StoredUser[], apps: Application[]): QueueEntry {
  const svc = loadServices().find((x) => x.id === b.serviceId);
  const app = apps
    .filter((a) => a.userId === b.userId && a.serviceId === b.serviceId && a.status !== "draft")
    .sort((x, y) => y.updatedAt - x.updatedAt)[0];
  return {
    id: b.id,
    number: b.number,
    branchId: b.branchId,
    date: b.date,
    time: b.time,
    serviceId: b.serviceId,
    service: svc?.name ?? { en: "—", hi: "—", kn: "—" },
    citizenName: b.walkin ? b.walkin.name : b.forPerson ? b.forPerson.name : users.find((u) => u.id === b.userId)?.name ?? "—",
    ...(b.forPerson ? { bookedBy: users.find((u) => u.id === b.userId)?.name ?? "—", relation: b.forPerson.relation } : {}),
    state: b.status === "served" ? "served" : b.status === "no_show" ? "no_show" : b.called ? "called" : "waiting",
    counter: b.called?.counter,
    calledAt: b.called?.at,
    ...(b.priority ? { priority: b.priority.kind, priorityBy: b.priority.by } : {}),
    ...(b.skippedAt && b.status === "booked" && !b.called ? { skipped: true } : {}),
    ...(b.recalls ? { recalls: b.recalls } : {}),
    ...(b.walkin ? { walkIn: true } : {}),
    ...(b.arrivedAt ? { arrived: true } : {}),
    appId: app?.id ?? null,
    appNumber: app?.number ?? null,
    appStatus: app?.status ?? null,
  };
}

export async function getQueue(filter: { serviceId?: string } = {}): Promise<QueueEntry[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk", "manager"]);
  const today = localDate(new Date());
  const users = read<StoredUser[]>(K.users, []);
  const apps = loadApps();
  return loadBookings()
    .filter((b) => b.branchId === me.branchId) // each branch sees only its own counter queue
    .filter((b) => b.date === today && ["booked", "served", "no_show"].includes(b.status))
    .filter((b) => !filter.serviceId || b.serviceId === filter.serviceId)
    .sort((x, y) => x.time.localeCompare(y.time) || x.createdAt - y.createdAt)
    .map((b) => toEntry(b, users, apps));
  // The list stays in slot-time order; "Call next" follows the queue order (priority first, missed turns last).
}

export async function callNext(opts: { counter: number; serviceId?: string }): Promise<QueueEntry> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const counter = Number(opts.counter);
  if (!isInt(counter, 1, 20)) throw new ApiError(422, "err.counter_invalid");
  const today = localDate(new Date());
  const all = loadBookings();
  counterFree(all, me.branchId!, counter);
  const next = all
    .filter((b) => b.branchId === me.branchId && b.status === "booked" && b.date === today && !b.called)
    .filter((b) => !opts.serviceId || b.serviceId === opts.serviceId)
    .sort(queueOrder)[0];
  if (!next) throw new ApiError(404, "err.queue_empty");
  return callTo(all, next, counter, me);
}

/** The counter must be open (not paused) and not already serving someone. */
function counterFree(all: Booking[], branchId: string, counter: number) {
  if (!isInt(counter, 1, 20)) throw new ApiError(422, "err.counter_invalid");
  const today = localDate(new Date());
  if (loadPauses().some((p) => p.branchId === branchId && p.counter === counter)) throw new ApiError(409, "err.counter_paused", { counter });
  const busy = all.find((b) => b.branchId === branchId && b.status === "booked" && b.date === today && b.called?.counter === counter);
  if (busy) throw new ApiError(409, "err.counter_busy", { number: busy.number, counter });
}

const turnText = (number: string, counter: number): L => ({
  en: `Token ${number}: it is your turn. Please go to Counter ${counter}.`,
  hi: `टोकन ${number}: आपकी बारी है। कृपया काउंटर ${counter} पर जाएँ।`,
  kn: `ಟೋಕನ್ ${number}: ನಿಮ್ಮ ಸರದಿ ಬಂದಿದೆ. ದಯವಿಟ್ಟು ಕೌಂಟರ್ ${counter} ಗೆ ಬನ್ನಿ.`,
});

function callTo(all: Booking[], next: Booking, counter: number, me: User): QueueEntry {
  next.called = { counter, at: Date.now(), by: me.id };
  nearAlerts(all, next);
  write(K.bookings, all);
  tell(next, turnText(next.number, counter), true);
  audit(actorOf(me), "queue.call", { targetId: next.id, detail: { number: next.number, counter, ...(next.priority ? { priority: next.priority.kind } : {}) } });
  return toEntry(next, read<StoredUser[]>(K.users, []), loadApps());
}

/** Call one particular waiting token (for example someone who missed their turn and came back). */
export async function callToken(bookingId: string, counterRaw: number): Promise<QueueEntry> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const counter = Number(counterRaw);
  const all = loadBookings();
  const b = all.find((x) => x.id === bookingId);
  if (!b || b.branchId !== me.branchId || b.status !== "booked" || b.date !== localDate(new Date())) throw new ApiError(404, "err.token_not_found");
  if (b.called) throw new ApiError(409, "err.already_called");
  counterFree(all, me.branchId!, counter);
  return callTo(all, b, counter, me);
}

/** A token of this clerk's branch that is at a counter now and that this clerk may act on. */
function calledToken(all: Booking[], bookingId: string, me: User): Booking & { called: NonNullable<Booking["called"]> } {
  const b = all.find((x) => x.id === bookingId);
  if (!b || b.branchId !== me.branchId || b.status !== "booked" || !b.called) throw new ApiError(409, "err.not_called");
  if (b.called.by && b.called.by !== me.id) throw new ApiError(403, "err.not_your_token");
  return b as Booking & { called: NonNullable<Booking["called"]> };
}

/** The customer did not come: put the token back in the queue (after the people waiting) and free the counter. */
export async function skipToken(bookingId: string): Promise<QueueEntry> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const all = loadBookings();
  const b = calledToken(all, bookingId, me);
  const counter = b.called.counter;
  delete (b as Booking).called;
  b.skippedAt = Date.now();
  delete b.arrivedAt; // they were not there: they check in again when they come back
  write(K.bookings, all);
  tell(b, {
    en: `Token ${b.number}: you were called but did not come. Tell the staff at the branch when you are there and they will call you again.`,
    hi: `टोकन ${b.number}: आपको बुलाया गया पर आप नहीं आए। शाखा पहुँचकर कर्मचारियों को बताएँ, वे आपको फिर बुलाएँगे।`,
    kn: `ಟೋಕನ್ ${b.number}: ನಿಮ್ಮನ್ನು ಕರೆಯಲಾಯಿತು ಆದರೆ ನೀವು ಬರಲಿಲ್ಲ. ಶಾಖೆಗೆ ಬಂದಾಗ ಸಿಬ್ಬಂದಿಗೆ ತಿಳಿಸಿ, ಅವರು ಮತ್ತೆ ಕರೆಯುತ್ತಾರೆ.`,
  });
  audit(actorOf(me), "queue.skip", { targetId: b.id, detail: { number: b.number, counter } });
  return toEntry(b, read<StoredUser[]>(K.users, []), loadApps());
}

/** Announce the token again (the board highlights it and the customer gets the message again). */
export async function recallToken(bookingId: string): Promise<QueueEntry> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const all = loadBookings();
  const b = calledToken(all, bookingId, me);
  if ((b.recalls ?? 0) >= 5) throw new ApiError(409, "err.recall_limit");
  b.recalls = (b.recalls ?? 0) + 1;
  b.called.at = Date.now();
  write(K.bookings, all);
  tell(b, turnText(b.number, b.called.counter), true);
  audit(actorOf(me), "queue.recall", { targetId: b.id, detail: { number: b.number, counter: b.called.counter, times: b.recalls } });
  return toEntry(b, read<StoredUser[]>(K.users, []), loadApps());
}

/** Send the customer to another counter (for example the loans desk). Whoever sits there serves the token. */
export async function transferToken(bookingId: string, toCounterRaw: number): Promise<QueueEntry> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const to = Number(toCounterRaw);
  const all = loadBookings();
  const b = calledToken(all, bookingId, me);
  const from = b.called.counter;
  if (to === from) throw new ApiError(422, "err.transfer_same");
  counterFree(all, me.branchId!, to);
  b.called = { counter: to, at: Date.now(), by: "" };
  write(K.bookings, all);
  notify(b.userId, {
    en: `Token ${b.number}: please go to Counter ${to}.`,
    hi: `टोकन ${b.number}: कृपया काउंटर ${to} पर जाएँ।`,
    kn: `ಟೋಕನ್ ${b.number}: ದಯವಿಟ್ಟು ಕೌಂಟರ್ ${to} ಗೆ ಹೋಗಿ.`,
  });
  audit(actorOf(me), "queue.transfer", { targetId: b.id, detail: { number: b.number, from, to } });
  return toEntry(b, read<StoredUser[]>(K.users, []), loadApps());
}

/**
 * Put a waiting token in the priority queue, or take it out (kind = null).
 * Staff decide at the branch: a customer's own request can be removed if it does not apply.
 */
export async function setTokenPriority(bookingId: string, kind: PriorityKind | null): Promise<QueueEntry> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk", "manager"]);
  if (kind !== null && !PRIORITY_KINDS.includes(kind)) throw new ApiError(422, "err.priority_kind");
  const all = loadBookings();
  const b = all.find((x) => x.id === bookingId);
  if (!b || b.branchId !== me.branchId || b.status !== "booked") throw new ApiError(404, "err.token_not_found");
  if (b.called) throw new ApiError(409, "err.already_called");
  const was = b.priority?.kind ?? "";
  if (was === (kind ?? "")) return toEntry(b, read<StoredUser[]>(K.users, []), loadApps());
  if (kind) b.priority = { kind, by: "staff", at: Date.now() };
  else delete b.priority;
  write(K.bookings, all);
  audit(actorOf(me), kind ? "queue.priority" : "queue.priority_clear", { targetId: b.id, detail: { number: b.number, ...(kind ? { kind } : { was }) } });
  return toEntry(b, read<StoredUser[]>(K.users, []), loadApps());
}

// ---------- counters: pause / resume ----------
interface PauseRec extends CounterPause {
  branchId: string;
  date: string;
}
/** A pause lasts for the day it was set. */
function loadPauses(): PauseRec[] {
  const today = localDate(new Date());
  return read<PauseRec[]>(K.pauses, []).filter((p) => p.date === today);
}

export async function getCounterPauses(): Promise<CounterPause[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk", "manager"]);
  return loadPauses()
    .filter((p) => p.branchId === me.branchId)
    .map(({ counter, at, by }) => ({ counter, at, by }))
    .sort((a, b) => a.counter - b.counter);
}

/** Close a counter for now (nobody can be called to it), or open it again. */
export async function setCounterPaused(counterRaw: number, paused: boolean): Promise<CounterPause[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk", "manager"]);
  const counter = Number(counterRaw);
  if (!isInt(counter, 1, 20)) throw new ApiError(422, "err.counter_invalid");
  const today = localDate(new Date());
  const list = loadPauses();
  const has = list.some((p) => p.branchId === me.branchId && p.counter === counter);
  if (paused && !has) {
    const busy = loadBookings().find((b) => b.branchId === me.branchId && b.status === "booked" && b.date === today && b.called?.counter === counter);
    if (busy) throw new ApiError(409, "err.counter_busy", { number: busy.number, counter });
    write(K.pauses, [...list, { branchId: me.branchId!, date: today, counter, at: Date.now(), by: me.name }]);
    audit(actorOf(me), "queue.pause", { detail: { counter } });
  } else if (!paused && has) {
    write(K.pauses, list.filter((p) => !(p.branchId === me.branchId && p.counter === counter)));
    audit(actorOf(me), "queue.resume", { detail: { counter } });
  }
  return loadPauses()
    .filter((p) => p.branchId === me.branchId)
    .map(({ counter: c, at, by }) => ({ counter: c, at, by }))
    .sort((a, b) => a.counter - b.counter);
}

/** The branch's public "now serving" screen. Anyone can open it: it shows token numbers and counters only. */
export async function getBoard(branchId: string): Promise<Board> {
  await delay();
  await ensureSeed();
  const br = loadBranches().find((b) => b.id === branchId && b.active);
  const bank = br && loadBanks().find((b) => b.id === br.bankId && b.active);
  if (!br || !bank) throw new ApiError(404, "err.branch_invalid");
  const today = localDate(new Date());
  const live = loadBookings().filter((b) => b.branchId === br.id && b.date === today && b.status === "booked");
  const waiting = live.filter((b) => !b.called).sort(queueOrder);
  return {
    bankName: bank.name,
    branchName: br.name,
    date: today,
    serving: live
      .filter((b) => b.called)
      .sort((a, b) => a.called!.counter - b.called!.counter)
      .map((b) => ({ number: b.number, counter: b.called!.counter, priority: !!b.priority, calledAt: b.called!.at, recalls: b.recalls ?? 0 })),
    next: waiting.filter((b) => !b.skippedAt).slice(0, 8).map((b) => ({ number: b.number, priority: !!b.priority })),
    waiting: waiting.length,
    paused: loadPauses().filter((p) => p.branchId === br.id).map((p) => p.counter).sort((a, b) => a - b),
    checkinCode: checkinCode(br.id, today),
  };
}

export async function finishToken(bookingId: string, outcome: "served" | "no_show"): Promise<QueueEntry> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  if (outcome !== "served" && outcome !== "no_show") throw new ApiError(422, "err.forbidden");
  const all = loadBookings();
  const b = all.find((x) => x.id === bookingId);
  if (!b || b.branchId !== me.branchId || b.status !== "booked" || !b.called) throw new ApiError(409, "err.not_called");
  if (b.called.by && b.called.by !== me.id) throw new ApiError(403, "err.not_your_token"); // "" = transferred here: this counter's clerk
  b.status = outcome;
  b.finishedAt = Date.now();
  write(K.bookings, all);
  audit(actorOf(me), outcome === "served" ? "queue.serve" : "queue.no_show", { targetId: b.id, detail: { number: b.number, counter: b.called.counter } });
  return toEntry(b, read<StoredUser[]>(K.users, []), loadApps());
}

// ---------- review ----------
const ref = (u: User) => ({ id: u.id, name: u.name });

function toStaffApp(a: Application, users: StoredUser[]): StaffApplication {
  const u = users.find((x) => x.id === a.userId);
  return { ...structuredClone(a), applicant: { name: u?.name ?? "—", email: u?.email ?? "—", phone: u?.phone ?? "—" } };
}

/** Staff only see submitted applications of their own branch; anything else looks missing. */
function staffApp(list: Application[], id: string, me: User): Application {
  const a = list.find((x) => x.id === id && x.status !== "draft" && x.branchId === me.branchId);
  if (!a) throw new ApiError(404, "err.app_not_found");
  return a;
}

/** Only the clerk who started the review may change its checks or move it on. */
function asReviewer(a: Application, me: User) {
  if (a.status !== "under_review") throw new ApiError(409, "err.app_wrong_state");
  if (a.reviewer?.id !== me.id) throw new ApiError(409, "err.not_reviewer", { name: a.reviewer?.name ?? "" });
}

function uncheckedCount(a: Application) {
  return Object.keys(a.files).filter((d) => (a.checks[d]?.status ?? "pending") === "pending").length;
}

export async function listApplicationsForStaff(filter: { status?: string; q?: string } = {}): Promise<StaffApplication[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk", "manager"]);
  const users = read<StoredUser[]>(K.users, []);
  const q = (filter.q ?? "").trim().toLowerCase();
  return loadApps()
    .filter((a) => a.status !== "draft" && a.branchId === me.branchId)
    .filter((a) => !filter.status || a.status === filter.status)
    .map((a) => toStaffApp(a, users))
    .filter(
      (a) =>
        !q ||
        [a.number ?? "", a.applicant.name, a.applicant.email, a.applicant.phone, a.form.fullName, a.serviceName.en].some((v) =>
          v.toLowerCase().includes(q),
        ),
    )
    .sort((x, y) => (x.submittedAt ?? 0) - (y.submittedAt ?? 0)); // oldest first: first come, first served
}

export async function getApplicationForStaff(id: string): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk", "manager"]);
  return toStaffApp(staffApp(loadApps(), id, me), read<StoredUser[]>(K.users, []));
}

export async function getStaffDocumentFile(id: string, docId: string): Promise<Blob> {
  await ensureSeed();
  const me = requireStaff(["clerk", "manager"]);
  const a = staffApp(loadApps(), id, me);
  if (!a.files[docId]) throw new ApiError(404, "err.doc_not_found");
  if (a.files[docId].blocked) throw new ApiError(410, "err.file_blocked");
  logView(me, a, docId); // every staff view is recorded; the customer can see who looked
  const b = await files.getFile(fileKey(a.id, docId));
  if (!b) throw new ApiError(404, "err.file_missing");
  return new Blob([b.data], { type: b.type });
}

function saveStaffApp(list: Application[], a: Application): StaffApplication {
  a.updatedAt = Date.now();
  saveApps(list);
  return toStaffApp(a, read<StoredUser[]>(K.users, []));
}

export async function startReview(id: string): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  if (a.status === "under_review" && a.reviewer?.id === me.id) return toStaffApp(a, read<StoredUser[]>(K.users, []));
  if (a.status === "under_review") throw new ApiError(409, "err.review_taken", { name: a.reviewer?.name ?? "" });
  if (a.status !== "submitted") throw new ApiError(409, "err.app_wrong_state");
  a.status = "under_review";
  a.reviewer = ref(me);
  a.history.push({ at: Date.now(), status: "under_review", by: "clerk" });
  audit(actorOf(me), "app.review_start", { targetId: a.id, targetName: a.serviceName, detail: { number: a.number ?? "" } });
  return saveStaffApp(list, a);
}

export async function setDocCheck(id: string, docId: string, status: "verified" | "rejected", reasonRaw = ""): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  asReviewer(a, me);
  if (!a.files[docId]) throw new ApiError(404, "err.doc_not_found");
  if (status !== "verified" && status !== "rejected") throw new ApiError(422, "err.forbidden");
  const reason = String(reasonRaw).trim().slice(0, 200);
  if (status === "rejected" && reason.length < 5) throw new ApiError(422, "err.reason_required", { field: "reason" });
  a.checks[docId] = { status, ...(status === "rejected" ? { reason } : {}), by: me.name, at: Date.now() };
  const docName = a.documents.find((d) => d.id === docId)?.name.en ?? docId;
  audit(actorOf(me), status === "verified" ? "app.doc_verify" : "app.doc_reject", {
    targetId: a.id,
    targetName: a.serviceName,
    detail: { number: a.number ?? "", doc: docName, ...(status === "rejected" ? { reason } : {}) },
  });
  return saveStaffApp(list, a);
}

export async function sendBackToCitizen(id: string, messageRaw: string): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  asReviewer(a, me);
  const pending = uncheckedCount(a);
  if (pending) throw new ApiError(422, "err.checks_pending", { n: pending });
  const rejected = Object.values(a.checks).filter((c) => c.status === "rejected").length;
  if (!rejected) throw new ApiError(422, "err.none_rejected");
  const message = String(messageRaw ?? "").trim().slice(0, 300);
  a.status = "action_required";
  a.citizenMessage = message || undefined;
  a.history.push({ at: Date.now(), status: "action_required", by: "clerk", ...(message ? { note: message } : {}) });
  notify(a.userId, {
    en: `Application ${a.number}: ${rejected} document(s) need to be uploaded again. Open Q-Tech to see why.`,
    hi: `आवेदन ${a.number}: ${rejected} दस्तावेज़ फिर से अपलोड करने हैं। कारण देखने के लिए Q-Tech खोलें।`,
    kn: `ಅರ್ಜಿ ${a.number}: ${rejected} ದಾಖಲೆ(ಗಳನ್ನು) ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಬೇಕು. ಕಾರಣ ನೋಡಲು Q-Tech ತೆರೆಯಿರಿ.`,
  });
  audit(actorOf(me), "app.send_back", { targetId: a.id, targetName: a.serviceName, detail: { number: a.number ?? "", rejected } });
  return saveStaffApp(list, a);
}

/**
 * Gold loans: the clerk records the test of the gold, done at the branch in front of the customer.
 * Value = net weight × purity × the bank's rate; the loan is capped by RBI's loan-to-value slabs.
 */
export async function recordAppraisal(id: string, input: { grossGrams: number; netGrams: number; karat: number; deductions: string }): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  asReviewer(a, me);
  if (!a.gold) throw new ApiError(422, "err.not_gold");
  const gross = Math.round(Number(input?.grossGrams) * 100) / 100;
  const net = Math.round(Number(input?.netGrams) * 100) / 100;
  const karat = Number(input?.karat) as Karat;
  const deductions = String(input?.deductions ?? "").trim().slice(0, 300);
  if (!(gross > 0) || gross > MAX_ORNAMENT_GRAMS + MAX_COIN_GRAMS) throw new ApiError(422, "err.appr_gross", { field: "gross" });
  if (!(net > 0) || net > gross) throw new ApiError(422, "err.appr_net", { field: "net" });
  if (![24, 22, 20, 18].includes(karat)) throw new ApiError(422, "err.gold_karat", { field: "karat", n: 1 });
  // RBI: any deduction must be explained to the borrower.
  if (net < gross && deductions.length < 5) throw new ApiError(422, "err.appr_deductions", { field: "deductions" });
  const rate = loadBanks().find((b) => b.id === a.bankId)?.goldRate?.perGram;
  if (!rate) throw new ApiError(409, "err.gold_rate_missing");
  const value = goldValue(net, karat, rate);
  const { amount, ltv } = maxLoan(value);
  a.appraisal = { grossGrams: gross, netGrams: net, karat, deductions, rate, value, loan: amount, ltv, by: ref(me), at: Date.now() };
  audit(actorOf(me), "app.appraise", { targetId: a.id, targetName: a.serviceName, detail: { number: a.number ?? "", net, karat, value, loan: amount } });
  return saveStaffApp(list, a);
}

export async function forwardToManager(id: string, recommendation: "approve" | "reject", noteRaw: string): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  asReviewer(a, me);
  const pending = uncheckedCount(a);
  if (pending) throw new ApiError(422, "err.checks_pending", { n: pending });
  if (recommendation !== "approve" && recommendation !== "reject") throw new ApiError(422, "err.forbidden");
  const rejected = Object.values(a.checks).some((c) => c.status === "rejected");
  if (recommendation === "approve" && rejected) throw new ApiError(422, "err.cannot_recommend_approve");
  // Gold loans: the gold must have been tested at the branch before anyone can recommend lending against it.
  if (recommendation === "approve" && a.gold && !a.appraisal) throw new ApiError(422, "err.gold_appraisal_required");
  const note = String(noteRaw ?? "").trim().slice(0, 300);
  if (recommendation === "reject" && note.length < 5) throw new ApiError(422, "err.reason_required", { field: "note" });
  a.status = "forwarded";
  a.recommendation = { decision: recommendation, note, by: ref(me), at: Date.now() };
  a.history.push({ at: Date.now(), status: "forwarded", by: "clerk" });
  audit(actorOf(me), "app.forward", { targetId: a.id, targetName: a.serviceName, detail: { number: a.number ?? "", recommendation } });
  return saveStaffApp(list, a);
}

export async function decideApplication(id: string, decision: "approve" | "reject", noteRaw: string): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  if (a.status !== "forwarded") throw new ApiError(409, "err.app_wrong_state");
  // Four-eyes rule: whoever reviewed the documents cannot also give the final decision.
  if (a.reviewer?.id === me.id || a.recommendation?.by.id === me.id) throw new ApiError(403, "err.own_work");
  if (decision !== "approve" && decision !== "reject") throw new ApiError(422, "err.forbidden");
  const note = String(noteRaw ?? "").trim().slice(0, 300);
  if (decision === "reject" && note.length < 5) throw new ApiError(422, "err.reason_required", { field: "note" });
  const status: AppStatus = decision === "approve" ? "approved" : "rejected";
  a.status = status;
  a.decision = { decision, note, by: ref(me), at: Date.now() };
  a.history.push({ at: Date.now(), status, by: "manager", ...(note ? { note } : {}) });
  notify(
    a.userId,
    decision === "approve"
      ? {
          en: `Application ${a.number} is APPROVED. Open Q-Tech for details.`,
          hi: `आवेदन ${a.number} स्वीकृत हो गया है। विवरण के लिए Q-Tech खोलें।`,
          kn: `ಅರ್ಜಿ ${a.number} ಅನುಮೋದನೆಯಾಗಿದೆ. ವಿವರಗಳಿಗೆ Q-Tech ತೆರೆಯಿರಿ.`,
        }
      : {
          en: `Application ${a.number} was rejected. Open Q-Tech to see the reason.`,
          hi: `आवेदन ${a.number} अस्वीकृत हुआ। कारण देखने के लिए Q-Tech खोलें।`,
          kn: `ಅರ್ಜಿ ${a.number} ತಿರಸ್ಕೃತವಾಗಿದೆ. ಕಾರಣ ನೋಡಲು Q-Tech ತೆರೆಯಿರಿ.`,
        },
  );
  audit(actorOf(me), decision === "approve" ? "app.approve" : "app.reject", {
    targetId: a.id,
    targetName: a.serviceName,
    detail: { number: a.number ?? "", ...(note ? { note } : {}) },
  });
  return saveStaffApp(list, a);
}

export async function returnToClerk(id: string, noteRaw: string): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  if (a.status !== "forwarded") throw new ApiError(409, "err.app_wrong_state");
  const note = String(noteRaw ?? "").trim().slice(0, 300);
  if (note.length < 5) throw new ApiError(422, "err.reason_required", { field: "note" });
  a.status = "under_review"; // same clerk continues
  delete a.recommendation;
  a.history.push({ at: Date.now(), status: "under_review", by: "manager", note, internal: true });
  audit(actorOf(me), "app.return", { targetId: a.id, targetName: a.serviceName, detail: { number: a.number ?? "", note } });
  return saveStaffApp(list, a);
}

/**
 * Manager: take an application away from the clerk reviewing it (clerk on leave, too slow ...).
 * clerkId = another active clerk of this branch, or null to put it back in "to review" for anyone.
 * The document checks done so far are kept.
 */
export async function reassignReview(id: string, clerkId: string | null): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  if (a.status !== "under_review") throw new ApiError(409, "err.app_wrong_state");
  const from = a.reviewer?.name ?? "";
  let to = "";
  if (clerkId) {
    const c = read<StoredUser[]>(K.staffUsers, []).find((u) => u.id === clerkId);
    if (!c || c.role !== "clerk" || c.branchId !== me.branchId || c.disabled) throw new ApiError(422, "err.clerk_invalid", { field: "clerk" });
    if (c.id === a.reviewer?.id) throw new ApiError(409, "err.same_reviewer", { field: "clerk" });
    a.reviewer = ref(toUser(c));
    to = c.name;
  } else {
    a.status = "submitted";
    delete a.reviewer;
  }
  a.history.push({ at: Date.now(), status: a.status, by: "manager", internal: true, note: to ? `Reassigned to ${to}` : "Returned to the review queue" });
  audit(actorOf(me), "app.reassign", { targetId: a.id, targetName: a.serviceName, detail: { number: a.number ?? "", from, to: to || "-" } });
  return saveStaffApp(list, a);
}

/** Who may see a record: manager = own branch, bank admin = own bank, super-admin = everything. */
function scopeOf(me: User) {
  const branches = loadBranches();
  return (x: { branchId: string; bankId?: string }) =>
    me.role === "superadmin" ? true : me.role === "admin" ? (x.bankId ?? branches.find((b) => b.id === x.branchId)?.bankId) === me.bankId : x.branchId === me.branchId;
}

/** Numbers for the reports page over the last `days` days (7 or 30), today included. */
export async function getReport(daysRaw = 7): Promise<Report> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager", "admin", "superadmin"]);
  const n = daysRaw === 30 ? 30 : 7;
  const mine = scopeOf(me);
  const now = new Date();
  const days = Array.from({ length: n }, (_, i) => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (n - 1 - i))));
  const idx = new Map(days.map((d, i) => [d, i]));
  const dayOf = (ms?: number | null) => (ms ? idx.get(localDate(new Date(ms))) : undefined);
  const tokens = days.map(() => ({ served: 0, noShow: 0, cancelled: 0, waiting: 0 }));
  const apps = days.map(() => ({ submitted: 0, approved: 0, rejected: 0 }));
  const hours = new Map<number, number>();
  const svc = new Map<string, { tokens: number; apps: number; approved: number }>();
  const row = (id: string) => svc.get(id) ?? (svc.set(id, { tokens: 0, apps: 0, approved: 0 }), svc.get(id)!);
  for (const b of loadBookings().filter(mine)) {
    const i = idx.get(b.date);
    if (i === undefined) continue;
    if (b.status === "served") tokens[i].served++;
    else if (b.status === "no_show" || b.status === "expired") tokens[i].noShow++;
    else if (b.status === "cancelled") tokens[i].cancelled++;
    else tokens[i].waiting++;
    if (b.status !== "cancelled") {
      const h = Number(b.time.slice(0, 2));
      hours.set(h, (hours.get(h) ?? 0) + 1);
      row(b.serviceId).tokens++;
    }
  }
  for (const a of loadApps().filter(mine)) {
    const i = dayOf(a.submittedAt);
    if (i !== undefined) {
      apps[i].submitted++;
      row(a.serviceId).apps++;
    }
    const j = a.decision && (a.status === "approved" || a.status === "rejected") ? dayOf(a.decision.at) : undefined;
    if (j !== undefined) {
      if (a.status === "approved") {
        apps[j].approved++;
        row(a.serviceId).approved++;
      } else apps[j].rejected++;
    }
  }
  const services = loadServices();
  const banks = loadBanks();
  const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
  return {
    days,
    tokens,
    apps,
    byService: [...svc.entries()]
      .map(([id, v]) => {
        const s = services.find((x) => x.id === id);
        return { id, name: s?.name ?? { en: id, hi: id, kn: id }, bank: banks.find((b) => b.id === s?.bankId)?.short ?? "", ...v };
      })
      .sort((a, b) => b.tokens + b.apps - (a.tokens + a.apps) || a.name.en.localeCompare(b.name.en)),
    byHour: [...hours.entries()].map(([hour, n]) => ({ hour, n })).sort((a, b) => a.hour - b.hour),
    totals: {
      tokens: sum(tokens, (t) => t.served + t.noShow + t.waiting),
      served: sum(tokens, (t) => t.served),
      noShow: sum(tokens, (t) => t.noShow),
      submitted: sum(apps, (a) => a.submitted),
      approved: sum(apps, (a) => a.approved),
      rejected: sum(apps, (a) => a.rejected),
    },
  };
}

/**
 * Rows for a spreadsheet download (first row = column names), limited to what the signed-in person may see.
 * No phone numbers, addresses or files. Every export is written to the audit log.
 */
export async function exportRows(kind: ExportKind): Promise<string[][]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager", "admin", "superadmin"]);
  const mine = scopeOf(me);
  const stamp = (ms?: number | null) => (ms ? new Date(ms).toISOString().slice(0, 16).replace("T", " ") : "");
  const branches = loadBranches();
  const banks = loadBanks();
  const services = loadServices();
  const brName = (id: string) => branches.find((b) => b.id === id)?.name.en ?? id;
  const bankOf = (branchId: string) => banks.find((b) => b.id === branches.find((x) => x.id === branchId)?.bankId)?.short ?? "";
  let rows: string[][];
  if (kind === "applications")
    rows = [
      ["Number", "Bank", "Branch", "Service", "Applicant", "Status", "Submitted (UTC)", "Decided (UTC)", "Decision note"],
      ...loadApps()
        .filter((a) => a.number && mine(a))
        .sort((a, b) => (b.submittedAt ?? 0) - (a.submittedAt ?? 0))
        .map((a) => [a.number!, a.bankName.en, a.branchName.en, a.serviceName.en, a.form.fullName, a.status, stamp(a.submittedAt), stamp(a.decision?.at), a.decision?.note ?? ""]),
    ];
  else if (kind === "tokens")
    rows = [
      ["Date", "Time", "Token", "Bank", "Branch", "Service", "Status", "Counter", "Called (UTC)", "Finished (UTC)"],
      ...loadBookings()
        .filter(mine)
        .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
        .map((b) => [b.date, b.time, b.number, bankOf(b.branchId), brName(b.branchId), services.find((s) => s.id === b.serviceId)?.name.en ?? b.serviceId, b.status, b.called ? String(b.called.counter) : "", stamp(b.called?.at), stamp(b.finishedAt)]),
    ];
  else if (kind === "audit")
    rows = [
      ["When (UTC)", "Who", "Role", "Action", "Target", "Details"],
      ...visibleAudit(me).map((e) => [stamp(e.at), e.actorName, e.actorRole, e.action, e.targetName?.en ?? "", Object.entries(e.detail ?? {}).map(([k, v]) => `${k}=${v}`).join("; ")]),
    ];
  else throw new ApiError(422, "err.export_kind");
  audit(actorOf(me), "report.export", { detail: { kind, rows: rows.length - 1 } });
  return rows;
}

export async function getStaffOverview(): Promise<StaffOverview> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager", "admin", "superadmin"]);
  // Manager: their branch. Bank admin: their bank. Super-admin: everything.
  const mine = (x: { branchId: string; bankId?: string }) =>
    me.role === "superadmin" ? true : me.role === "admin" ? (x.bankId ?? loadBranches().find((b) => b.id === x.branchId)?.bankId) === me.bankId : x.branchId === me.branchId;
  const apps = loadApps().filter(mine);
  const today = localDate(new Date());
  const isToday = (ms?: number) => !!ms && localDate(new Date(ms)) === today;
  const count = (s: AppStatus) => apps.filter((a) => a.status === s).length;
  const bookings = loadBookings().filter((b) => b.date === today && mine(b));
  return {
    waitingReview: count("submitted"),
    inReview: count("under_review"),
    actionNeeded: count("action_required"),
    awaitingDecision: count("forwarded"),
    approvedToday: apps.filter((a) => a.status === "approved" && isToday(a.decision?.at)).length,
    rejectedToday: apps.filter((a) => a.status === "rejected" && isToday(a.decision?.at)).length,
    queueWaiting: bookings.filter((b) => b.status === "booked").length,
    servedToday: bookings.filter((b) => b.status === "served").length,
  };
}

// =====================================================================
// PRIVACY AND RECORDS (part 9 of the backend)
// =====================================================================
const CONSENT_VERSION = 1;
const hasConsent = (userId: string) => (read<Record<string, Consent>>(K.consent, {})[userId]?.version ?? 0) >= CONSENT_VERSION;

export async function getConsent(): Promise<Consent | null> {
  await ensureSeed();
  const me = requireUser(["customer"]);
  return hasConsent(me.id) ? read<Record<string, Consent>>(K.consent, {})[me.id] : null;
}

export async function giveConsent(): Promise<Consent> {
  await ensureSeed();
  const me = requireUser(["customer"]);
  const all = read<Record<string, Consent>>(K.consent, {});
  if (hasConsent(me.id)) return all[me.id];
  const c: Consent = { version: CONSENT_VERSION, at: Date.now() };
  all[me.id] = c;
  write(K.consent, all);
  audit(actorOf(me), "privacy.consent", { detail: { version: CONSENT_VERSION } });
  return c;
}

/** One entry per person per document per 10 minutes (opening the same file again is not a new event). */
function logView(me: User, a: Application, docId: string) {
  const recent = read<AuditEntry[]>(K.audit, []).some(
    (e) => e.action === "doc.view" && e.actorId === me.id && e.targetId === a.id && e.detail?.docId === docId && e.at > Date.now() - 600_000,
  );
  if (recent) return;
  const d = a.documents.find((x) => x.id === docId);
  audit(actorOf(me), "doc.view", {
    targetId: a.id,
    targetName: a.serviceName,
    bankId: a.bankId,
    branchId: a.branchId,
    detail: { docId, doc: d?.name.en ?? docId, number: a.number ?? "" },
  });
}

export async function listDocumentViews(id: string): Promise<DocView[]> {
  await ensureSeed();
  const me = requireUser(["customer"]);
  const a = ownApp(loadApps(), id, me);
  return read<AuditEntry[]>(K.audit, [])
    .filter((e) => e.action === "doc.view" && e.targetId === a.id)
    .map((e) => ({ at: e.at, role: e.actorRole, docId: String(e.detail?.docId ?? "") })); // no staff names for customers
}

/** Super-admin: walk the hash chain, oldest first, and report the first entry that does not fit. */
export async function verifyAuditLog(): Promise<AuditCheck> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["superadmin"]);
  const log = read<AuditEntry[]>(K.audit, []).slice().reverse();
  // The offline log keeps only the newest entries, so the oldest one kept is trusted as the start.
  let prev = log[0]?.prevHash ?? ZERO_HASH;
  let n = 0;
  for (const e of log) {
    if (e.prevHash !== prev || e.hash !== chainHash(prev, { ...e, hash: undefined, prevHash: undefined })) {
      return { ok: false, checked: n, brokenAt: { id: e.id, at: e.at, action: e.action } };
    }
    prev = e.hash!;
    n++;
  }
  audit(actorOf(me), "audit.verify", { detail: { entries: n } });
  return { ok: true, checked: n, lastHash: prev, at: Date.now() };
}

// =====================================================================
// Stage 16: SMS alerts, walk-in tokens, arrival check-in
// =====================================================================

const NEAR_AHEAD = 2;
const nearText = (number: string, ahead: number): L => ({
  en: `Token ${number}: your turn is close (${ahead} ahead of you). Please come to the branch now.`,
  hi: `टोकन ${number}: आपकी बारी पास है (आपसे पहले ${ahead})। कृपया अभी शाखा आएँ।`,
  kn: `ಟೋಕನ್ ${number}: ನಿಮ್ಮ ಸರದಿ ಹತ್ತಿರದಲ್ಲಿದೆ (ನಿಮಗಿಂತ ಮುಂದೆ ${ahead}). ದಯವಿಟ್ಟು ಈಗ ಶಾಖೆಗೆ ಬನ್ನಿ.`,
});
/** After a call: everyone now 2 or fewer places from the counter (same branch, day and service) gets one alert. */
function nearAlerts(all: Booking[], called: Booking) {
  all
    .filter((b) => b.branchId === called.branchId && b.date === called.date && b.serviceId === called.serviceId && b.status === "booked" && !b.called && !b.skippedAt)
    .sort(queueOrder)
    .slice(0, NEAR_AHEAD + 1)
    .forEach((b, ahead) => {
      if (b.nearAlertedAt) return;
      b.nearAlertedAt = Date.now();
      tell(b, nearText(b.number, ahead), true);
    });
}

/** Today's code for the check-in QR at a branch door. Changes every day; shown on the branch's own screen. */
function checkinCode(branchId: string, date: string): string {
  let secret = read<string>("qtech.checkinSecret", "");
  if (!secret) write("qtech.checkinSecret", (secret = uid() + uid()));
  return sha256(secret + "|" + branchId + "|" + date).slice(0, 8);
}

/** The customer scanned the QR at the branch door: they are here. */
export async function checkIn(input: { branchId: string; code: string }): Promise<Token> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const all = loadBookings();
  const b = activeOf(me.id, all);
  if (!b) throw new ApiError(404, "err.no_booking");
  if (b.branchId !== input.branchId) throw new ApiError(409, "err.checkin_branch");
  const today = localDate(new Date());
  if (b.date !== today) throw new ApiError(409, "err.checkin_day");
  if (String(input.code ?? "").trim().toLowerCase() !== checkinCode(b.branchId, today)) throw new ApiError(422, "err.checkin_code");
  if (!b.arrivedAt) {
    b.arrivedAt = Date.now();
    write(K.bookings, all);
    audit(actorOf(me), "queue.checkin", { targetId: b.id, detail: { number: b.number }, bankId: findService(b.serviceId).bankId, branchId: b.branchId });
  }
  return toToken(b, all);
}

/** A clerk makes a token for someone at the counter who has no account or phone app. */
export async function createWalkIn(input: { serviceId: string; name: string; phone?: string; priority?: PriorityKind | null }): Promise<WalkInSlip> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk"]);
  const name = String(input.name ?? "").trim().slice(0, 60);
  validateName(name);
  const phone = String(input.phone ?? "").replace(/\s+/g, "");
  if (phone && !/^\d{10}$/.test(phone)) throw new ApiError(422, "err.phone_invalid", { field: "phone" });
  if (input.priority && !PRIORITY_KINDS.includes(input.priority)) throw new ApiError(422, "err.priority_kind");
  const svc = loadServices().find((x) => x.id === input.serviceId);
  if (!svc || !svc.active || svc.bankId !== me.bankId) throw new ApiError(404, "err.service_not_found");
  const br = loadBranches().find((x) => x.id === me.branchId && x.active);
  if (!br) throw new ApiError(422, "err.branch_invalid");
  const now = new Date();
  const today = localDate(now);
  const all = loadBookings();
  const b: Booking = {
    id: uid(),
    userId: "",
    serviceId: svc.id,
    branchId: br.id,
    date: today,
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    number: nextNumber(svc, br.id, today, all),
    status: "booked",
    createdAt: Date.now(),
    walkin: { name, ...(phone ? { phone } : {}) },
    arrivedAt: Date.now(),
    ...(input.priority ? { priority: { kind: input.priority, by: "staff" as const, at: Date.now() } } : {}),
  };
  const next = [...all, b];
  write(K.bookings, next);
  const tok = toToken(b, next);
  tell(b, {
    en: `Q-Tech token ${b.number} at ${br.name.en}. ${tok.peopleAhead} ahead of you. We will send an SMS when it is your turn.`,
    hi: `Q-Tech टोकन ${b.number}, ${br.name.hi || br.name.en}। आपसे पहले ${tok.peopleAhead}। आपकी बारी आने पर SMS आएगा।`,
    kn: `Q-Tech ಟೋಕನ್ ${b.number}, ${br.name.kn || br.name.en}. ನಿಮಗಿಂತ ಮುಂದೆ ${tok.peopleAhead}. ನಿಮ್ಮ ಸರದಿ ಬಂದಾಗ SMS ಬರುತ್ತದೆ.`,
  }, true);
  audit(actorOf(me), "queue.walkin", { targetId: b.id, detail: { number: b.number, ...(b.priority ? { priority: b.priority.kind } : {}) } });
  return { entry: toEntry(b, read<StoredUser[]>(K.users, []), loadApps()), peopleAhead: tok.peopleAhead, estWaitMinutes: tok.estWaitMinutes };
}

// =====================================================================
// Stage 18: book for a family member, learned wait times, second Aadhaar check
// =====================================================================

/** Check and tidy "this token is for someone else". */
function cleanForPerson(p?: ForPerson | null): ForPerson | undefined {
  if (!p) return undefined;
  const name = String(p.name ?? "").trim().slice(0, 60);
  validateName(name);
  if (!RELATIONS.includes(p.relation)) throw new ApiError(422, "err.relation", { field: "relation" });
  const phone = String(p.phone ?? "").replace(/\s+/g, "");
  if (phone && !/^\d{10}$/.test(phone)) throw new ApiError(422, "err.phone_invalid", { field: "phone" });
  return { name, relation: p.relation, ...(phone ? { phone } : {}) };
}

/** An SMS to the family member's own phone (shown in the demo inbox). */
function tellFamily(b: Booking, text: L, _sms: boolean) {
  if (!b.forPerson?.phone) return;
  const inbox = read<DemoMessage[]>(K.inbox, []);
  const to = maskPhone(b.forPerson.phone);
  inbox.unshift({ id: uid(), to, text, purpose: "notice", sentAt: Date.now(), sms: to });
  write(K.inbox, inbox.slice(0, 20));
}

const bookedText = (b: Booking, by: string): L => ({
  en: `${by} booked Q-Tech token ${b.number} for you on ${b.date} at ${b.time}. We will SMS you when it is your turn.`,
  hi: `${by} ने आपके लिए ${b.date} को ${b.time} बजे का Q-Tech टोकन ${b.number} बुक किया है। आपकी बारी आने पर SMS आएगा।`,
  kn: `${by} ಅವರು ನಿಮಗಾಗಿ ${b.date} ರಂದು ${b.time} ಕ್ಕೆ Q-Tech ಟೋಕನ್ ${b.number} ಬುಕ್ ಮಾಡಿದ್ದಾರೆ. ನಿಮ್ಮ ಸರದಿ ಬಂದಾಗ SMS ಬರುತ್ತದೆ.`,
});
const movedText = (b: Booking): L => ({
  en: `Token ${b.number} moved to ${b.date} at ${b.time}.`,
  hi: `टोकन ${b.number} अब ${b.date} को ${b.time} बजे है।`,
  kn: `ಟೋಕನ್ ${b.number} ಅನ್ನು ${b.date} ರಂದು ${b.time} ಕ್ಕೆ ಬದಲಾಯಿಸಲಾಗಿದೆ.`,
});

/**
 * Learned wait time. Minutes per person = the median of this branch's last 50 visits for the service
 * (called → finished), pulled toward the bank's own figure when there are few visits (shrinkage, k = 5),
 * divided across the counters that served this service in the last hour.
 */
const SHRINK_K = 5;
function waitOf(b: Booking, all: Booking[], ahead: number, avgMinutes: number): { estWaitMinutes: number; waitModel: WaitModel } {
  const mins = all
    .filter((x) => x.status === "served" && x.serviceId === b.serviceId && x.branchId === b.branchId && x.called && x.finishedAt)
    .sort((x, y) => y.finishedAt! - x.finishedAt!)
    .map((x) => (x.finishedAt! - x.called!.at) / 60000)
    .filter((m) => m >= 0.5 && m <= 120)
    .slice(0, 50)
    .sort((x, y) => x - y);
  const n = mins.length;
  const median = n ? (n % 2 ? mins[(n - 1) / 2] : (mins[n / 2 - 1] + mins[n / 2]) / 2) : avgMinutes;
  const perPerson = Math.round(((n * median + SHRINK_K * avgMinutes) / (n + SHRINK_K)) * 10) / 10;
  const hourAgo = Date.now() - 3600_000;
  const counters = Math.max(1, new Set(all.filter((x) => x.serviceId === b.serviceId && x.branchId === b.branchId && x.called && x.called.at > hourAgo).map((x) => x.called!.counter)).size);
  return { estWaitMinutes: Math.round((ahead * perPerson) / counters), waitModel: { perPerson, counters, samples: n } };
}

/**
 * The bank's computer (the clerk or manager opening the file) read the stored Aadhaar image again.
 * fullNumbers = how many full, valid 12-digit Aadhaar numbers it found. Any at all: the file is deleted,
 * marked "upload again", and the customer is told. None: the file is marked as checked.
 */
export async function reportMaskCheck(id: string, docId: string, fullNumbers: number): Promise<StaffApplication> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["clerk", "manager"]);
  const list = loadApps();
  const a = staffApp(list, id, me);
  const f = a.files[docId];
  if (!f) throw new ApiError(404, "err.doc_not_found");
  if (f.blocked) return toStaffApp(a, read<StoredUser[]>(K.users, []));
  const n = Math.max(0, Math.floor(Number(fullNumbers) || 0));
  f.maskCheck = { ok: n === 0, by: me.name, at: Date.now() };
  if (n > 0) {
    await files.deleteFile(fileKey(a.id, docId));
    f.blocked = true;
    if (a.status === "submitted" || a.status === "under_review")
      a.checks[docId] = { status: "rejected", reason: AADHAAR_BLOCK_REASON, by: me.name, at: Date.now() };
    notify(a.userId, {
      en: `Application ${a.number}: your Aadhaar file showed the full number, so we deleted it. Please upload it again: Q-Tech hides the first 8 digits for you.`,
      hi: `आवेदन ${a.number}: आपकी आधार फ़ाइल में पूरा नंबर दिख रहा था, इसलिए हमने उसे हटा दिया। कृपया फिर से अपलोड करें: Q-Tech पहले 8 अंक आपके लिए छिपा देता है।`,
      kn: `ಅರ್ಜಿ ${a.number}: ನಿಮ್ಮ ಆಧಾರ್ ಫೈಲ್‌ನಲ್ಲಿ ಪೂರ್ಣ ಸಂಖ್ಯೆ ಕಾಣುತ್ತಿತ್ತು, ಆದ್ದರಿಂದ ಅದನ್ನು ಅಳಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ: Q-Tech ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ನಿಮಗಾಗಿ ಮರೆಮಾಡುತ್ತದೆ.`,
    });
    const docName = a.documents.find((d) => d.id === docId)?.name.en ?? docId;
    audit(actorOf(me), "app.aadhaar_blocked", { targetId: a.id, targetName: a.serviceName, detail: { number: a.number ?? "", doc: docName } });
  }
  return saveStaffApp(list, a);
}
const AADHAAR_BLOCK_REASON = "The full Aadhaar number was visible, so the file was deleted. Upload it again: Q-Tech hides the first 8 digits for you.";

// =====================================================================
// Stage 19: feedback and complaints, branch insights, best time to visit
// =====================================================================

interface StoredFeedback {
  id: string;
  bookingId: string;
  userId: string;
  branchId: string;
  bankId: string;
  stars: number;
  comment: string;
  complaint: boolean;
  status: "none" | "open" | "resolved";
  reply?: string;
  repliedBy?: string;
  repliedAt?: number;
  resolvedAt?: number;
  createdAt: number;
}
const FEEDBACK_KEY = "qtech.feedback";
const ESCALATE_MS = 3 * 24 * 3600_000;
const loadFeedback = () => read<StoredFeedback[]>(FEEDBACK_KEY, []);

function feedbackOut(f: StoredFeedback, staffView: boolean): FeedbackItem {
  const b = loadBookings().find((x) => x.id === f.bookingId);
  const svc = loadServices().find((s) => s.id === b?.serviceId);
  const br = loadBranches().find((x) => x.id === f.branchId);
  const staff = read<StoredUser[]>(K.staffUsers, []);
  const users = read<StoredUser[]>(K.users, []);
  return {
    id: f.id,
    bookingId: f.bookingId,
    number: b?.number ?? "",
    service: svc?.name ?? { en: "", hi: "", kn: "" },
    branch: br?.name ?? { en: "", hi: "", kn: "" },
    branchId: f.branchId,
    date: b?.date ?? "",
    counter: b?.called?.counter ?? null,
    stars: f.stars,
    comment: f.comment,
    complaint: f.complaint,
    status: f.status,
    createdAt: f.createdAt,
    ...(f.reply ? { reply: f.reply, repliedBy: f.repliedBy, repliedAt: f.repliedAt } : {}),
    ...(f.resolvedAt ? { resolvedAt: f.resolvedAt } : {}),
    ...(f.status === "open" && Date.now() - f.createdAt > ESCALATE_MS ? { escalated: true } : {}),
    ...(staffView
      ? {
          clerkName: staff.find((u) => u.id === b?.called?.by)?.name ?? "",
          citizenName: b?.walkin?.name ?? b?.forPerson?.name ?? users.find((u) => u.id === f.userId)?.name ?? "—",
        }
      : {}),
  };
}

/** The customer's latest served visit (last 7 days) that has no rating yet. */
export async function getPendingFeedback(): Promise<PendingFeedback | null> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const done = new Set(loadFeedback().map((f) => f.bookingId));
  const b = loadBookings()
    .filter((x) => x.userId === me.id && x.status === "served" && (x.finishedAt ?? 0) > Date.now() - 7 * 24 * 3600_000 && !done.has(x.id))
    .sort((x, y) => (y.finishedAt ?? 0) - (x.finishedAt ?? 0))[0];
  if (!b) return null;
  return {
    bookingId: b.id,
    number: b.number,
    service: findService(b.serviceId).name,
    branch: loadBranches().find((x) => x.id === b.branchId)?.name ?? { en: "", hi: "", kn: "" },
    date: b.date,
    counter: b.called?.counter ?? null,
  };
}

/** Rate a visit (1-5). 1-2 stars, or ticking "complaint", opens a complaint for the branch manager. */
export async function giveFeedback(input: { bookingId: string; stars: number; comment?: string; complaint?: boolean }): Promise<FeedbackItem> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  const b = loadBookings().find((x) => x.id === input.bookingId && x.userId === me.id);
  if (!b) throw new ApiError(404, "err.no_booking");
  if (b.status !== "served") throw new ApiError(409, "err.feedback_not_served");
  const stars = Number(input.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new ApiError(422, "err.feedback_stars", { field: "stars" });
  const comment = String(input.comment ?? "").trim();
  if (comment.length > 500) throw new ApiError(422, "err.feedback_long", { field: "comment" });
  const complaint = !!input.complaint || stars <= 2;
  if (complaint && comment.length < 5) throw new ApiError(422, "err.feedback_say_more", { field: "comment" });
  const list = loadFeedback();
  if (list.some((f) => f.bookingId === b.id)) throw new ApiError(409, "err.feedback_done");
  const f: StoredFeedback = {
    id: uid(), bookingId: b.id, userId: me.id, branchId: b.branchId, bankId: findService(b.serviceId).bankId,
    stars, comment, complaint, status: complaint ? "open" : "none", createdAt: Date.now(),
  };
  write(FEEDBACK_KEY, [...list, f]);
  if (complaint)
    audit(actorOf(me), "feedback.complaint", { targetId: f.id, detail: { number: b.number, stars }, bankId: f.bankId, branchId: f.branchId });
  return feedbackOut(f, false);
}

/** The customer's own complaints and ratings, newest first. */
export async function listMyFeedback(): Promise<FeedbackItem[]> {
  await delay();
  await ensureSeed();
  const me = requireUser(["customer"]);
  return loadFeedback().filter((f) => f.userId === me.id).sort((a, b) => b.createdAt - a.createdAt).map((f) => feedbackOut(f, false));
}

/** Manager: their branch. Bank admin: the whole bank (escalated complaints first). */
export async function listFeedback(filter: { status?: "open" | "resolved" | "all" } = {}): Promise<FeedbackItem[]> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager", "admin", "superadmin"]);
  const mine = scopeOf(me);
  const st = filter.status ?? "open";
  return loadFeedback()
    .filter((f) => mine(f) && (st === "all" ? true : f.status === st))
    .map((f) => feedbackOut(f, true))
    .sort((a, b) => Number(!!b.escalated) - Number(!!a.escalated) || b.createdAt - a.createdAt)
    .slice(0, 200);
}

/** Answer a complaint (the customer is told), and optionally close it. */
export async function replyFeedback(input: { id: string; reply: string; resolve: boolean }): Promise<FeedbackItem> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager", "admin", "superadmin"]);
  const list = loadFeedback();
  const f = list.find((x) => x.id === input.id && scopeOf(me)(x));
  if (!f || !f.complaint) throw new ApiError(404, "err.feedback_not_found");
  if (f.status === "resolved") throw new ApiError(409, "err.feedback_closed");
  const reply = String(input.reply ?? "").trim();
  if (reply.length < 5 || reply.length > 500) throw new ApiError(422, "err.feedback_reply", { field: "reply" });
  f.reply = reply;
  f.repliedBy = me.name;
  f.repliedAt = Date.now();
  if (input.resolve) {
    f.status = "resolved";
    f.resolvedAt = Date.now();
  }
  write(FEEDBACK_KEY, list);
  const b = loadBookings().find((x) => x.id === f.bookingId);
  notify(f.userId, {
    en: `About your visit with token ${b?.number ?? ""}: ${reply}`,
    hi: `टोकन ${b?.number ?? ""} वाली आपकी विज़िट के बारे में: ${reply}`,
    kn: `ಟೋಕನ್ ${b?.number ?? ""} ಭೇಟಿಯ ಬಗ್ಗೆ: ${reply}`,
  });
  audit(actorOf(me), "feedback.reply", { targetId: f.id, detail: { number: b?.number ?? "", resolved: input.resolve ? "yes" : "no" }, bankId: f.bankId, branchId: f.branchId });
  return feedbackOut(f, true);
}

const weekdayOf = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7; // Monday = 0
};
const slotMs = (ymd: string, hm: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d, Number(hm.slice(0, 2)), Number(hm.slice(3, 5))).getTime();
};
const medianOf = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return Math.round((n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) * 10) / 10;
};
const round1 = (x: number) => Math.round(x * 10) / 10;

/** The last `days` days before today, oldest first. */
function pastDays(days: number): string[] {
  const now = new Date();
  return Array.from({ length: days }, (_, i) => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + i)));
}

/** Visits per weekday x hour, averaged over how many of that weekday fall in the period. */
function heatOf(list: Booking[], dayList: string[]) {
  const set = new Set(dayList);
  const visits = list.filter((b) => set.has(b.date) && b.status !== "cancelled");
  const hours = [...new Set([10, 11, 12, 13, 14, 15, 16, ...visits.map((b) => Number(b.time.slice(0, 2)))])].sort((a, b) => a - b);
  const perWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dayList) perWeekday[weekdayOf(d)]++;
  const heat = Array.from({ length: 6 }, () => hours.map(() => 0));
  for (const b of visits) {
    const w = weekdayOf(b.date);
    if (w > 5) continue;
    heat[w][hours.indexOf(Number(b.time.slice(0, 2)))]++;
  }
  return { visits: visits.length, hours, heat: heat.map((row, w) => row.map((n) => round1(n / Math.max(1, perWeekday[w])))) };
}

/** Manager's Insights page: what the branch's own history says. */
export async function getInsights(daysRaw = 28): Promise<BranchInsights> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager"]);
  const days = daysRaw === 56 ? 56 : 28;
  const dayList = pastDays(days);
  const set = new Set(dayList);
  const mine = loadBookings().filter((b) => b.branchId === me.branchId);
  const { visits, hours, heat } = heatOf(mine, dayList);
  const done = mine.filter((b) => set.has(b.date) && (b.status === "served" || b.status === "no_show" || b.status === "expired"));
  const served = done.filter((b) => b.status === "served" && b.called && b.finishedAt);
  const handle = (b: Booking) => (b.finishedAt! - b.called!.at) / 60000;
  const okHandle = (m: number) => m >= 0.5 && m <= 120;
  const waits = new Map<number, number[]>();
  for (const b of served) {
    const w = (b.called!.at - slotMs(b.date, b.time)) / 60000;
    if (w < 0 || w > 240) continue;
    const h = Number(b.time.slice(0, 2));
    waits.set(h, [...(waits.get(h) ?? []), w]);
  }
  const fb = loadFeedback().filter((f) => f.branchId === me.branchId);
  const fbByBooking = new Map(fb.map((f) => [f.bookingId, f]));
  const counters = [...new Set(served.map((b) => b.called!.counter))].sort((a, b) => a - b).map((c) => {
    const mineC = served.filter((b) => b.called!.counter === c);
    const rated = mineC.map((b) => fbByBooking.get(b.id)).filter(Boolean) as StoredFeedback[];
    return {
      counter: c,
      served: mineC.length,
      medianMinutes: medianOf(mineC.map(handle).filter(okHandle)),
      stars: rated.length ? round1(rated.reduce((s, f) => s + f.stars, 0) / rated.length) : null,
      ratings: rated.length,
    };
  });
  const services = [...new Set(done.map((b) => b.serviceId))].map((id) => {
    const d = done.filter((b) => b.serviceId === id);
    const s = d.filter((b) => b.status === "served" && b.called && b.finishedAt);
    return {
      id,
      name: findService(id).name,
      served: s.length,
      noShowRate: d.length ? Math.round(((d.length - s.length) / d.length) * 100) : 0,
      medianMinutes: medianOf(s.map(handle).filter(okHandle)),
    };
  }).sort((a, b) => b.served - a.served);
  // Peak: the busiest weekday-hour.
  let peak: BranchInsights["peak"] = null;
  heat.forEach((row, w) => row.forEach((n, i) => { if (n > 0 && (!peak || n > heat[peak.weekday][hours.indexOf(peak.hour)])) peak = { weekday: w, hour: hours[i] }; }));
  // Tips for the rest of today: expected visits that hour x typical minutes each / 60 = counters needed.
  const all = medianOf(served.map(handle).filter(okHandle)) ?? 10;
  const now = new Date();
  const wd = (now.getDay() + 6) % 7;
  const open = Math.max(1, new Set(mine.filter((b) => b.called && b.called.at > Date.now() - 3600_000).map((b) => b.called!.counter)).size);
  const tips = wd > 5 ? [] : hours.filter((h) => h > now.getHours()).map((h) => {
    const expected = heat[wd][hours.indexOf(h)];
    return { hour: h, expected, needed: Math.max(1, Math.ceil((expected * all) / 60)), open };
  }).filter((t) => t.needed > t.open);
  const ratings = fb.filter((f) => set.has(loadBookings().find((b) => b.id === f.bookingId)?.date ?? ""));
  return {
    days, visits, hours, heat,
    waitByHour: [...waits.entries()].sort((a, b) => a[0] - b[0]).map(([hour, ws]) => ({ hour, minutes: round1(ws.reduce((s, x) => s + x, 0) / ws.length), n: ws.length })),
    counters, services,
    rating: {
      average: ratings.length ? round1(ratings.reduce((s, f) => s + f.stars, 0) / ratings.length) : null,
      count: ratings.length,
      open: fb.filter((f) => f.status === "open").length,
      escalated: fb.filter((f) => f.status === "open" && Date.now() - f.createdAt > ESCALATE_MS).length,
    },
    peak, tips,
  };
}

/** For customers choosing a time: how busy each hour usually is (last 8 weeks). Null until there is enough history. */
export async function getBestTimes(branchId: string): Promise<BestTimes | null> {
  await delay();
  await ensureSeed();
  const { visits, hours, heat } = heatOf(loadBookings().filter((b) => b.branchId === branchId), pastDays(56));
  if (visits < 30) return null;
  const flat = heat.flat().filter((n) => n > 0).sort((a, b) => a - b);
  const lo = flat[Math.floor(flat.length / 3)] ?? 0;
  const hi = flat[Math.floor((flat.length * 2) / 3)] ?? 0;
  return { hours, levels: heat.map((row) => row.map((n) => (n === 0 ? -1 : n <= lo ? 0 : n >= hi ? 2 : 1))) };
}

/**
 * Offline demo only: 4 weeks of sample visits (walk-ins named "Sample visitor") and some ratings at the manager's
 * branch, so the Insights page and the best-time hints have something to show. Never offered with a real database.
 */
export async function addSampleHistory(): Promise<number> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager"]);
  let seed = [...me.branchId!].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const svcs = loadServices().filter((s) => s.bankId === me.bankId && s.active).slice(0, 4);
  const all = loadBookings();
  const fb = loadFeedback();
  const shape: Record<number, number> = { 10: 3, 11: 6, 12: 5, 14: 3, 15: 5, 16: 2 };
  let made = 0;
  for (const d of pastDays(28)) {
    const w = weekdayOf(d);
    if (w === 6) continue;
    for (const [hs, base] of Object.entries(shape)) {
      const h = Number(hs);
      const n = Math.round(base * (w === 0 ? 1.4 : w === 5 ? 0.7 : 1) * (0.7 + rnd() * 0.6));
      for (let i = 0; i < n; i++) {
        const svc = svcs[Math.floor(rnd() * svcs.length)];
        const time = `${pad(h)}:${pad(Math.floor(rnd() * 4) * 15)}`;
        const start = slotMs(d, time);
        // Stage 21: misses follow a pattern the no-show model can learn: late hours and bookings made long ahead.
        const lead = Math.floor(rnd() * 6);
        const noShow = rnd() < 0.04 + (h >= 15 ? 0.12 : 0) + (lead >= 3 ? 0.1 : 0);
        const called = start + Math.round((base * 2 + rnd() * 8) * 60000);
        const mins = Math.max(2, Math.round(svc.avgMinutes * (0.6 + rnd() * 0.8)));
        const b: Booking = {
          id: uid(), userId: "", serviceId: svc.id, branchId: me.branchId!, date: d, time,
          number: `${svc.prefix}-S${pad(made % 100)}`, status: noShow ? "no_show" : "served", createdAt: start - lead * 86400000 - 3600000,
          walkin: { name: "Sample visitor" },
          ...(noShow ? {} : { called: { counter: 1 + Math.floor(rnd() * 3), at: called, by: "" }, finishedAt: called + mins * 60000 }),
        };
        all.push(b);
        made++;
        if (!noShow && rnd() < 0.5) {
          const stars = rnd() < 0.1 ? 2 : rnd() < 0.3 ? 3 : rnd() < 0.6 ? 4 : 5;
          fb.push({ id: uid(), bookingId: b.id, userId: "", branchId: me.branchId!, bankId: me.bankId!, stars, comment: stars <= 2 ? "Sample: waited long at the counter." : "",
            complaint: false, status: "none", createdAt: b.finishedAt! });
        }
      }
    }
  }
  write(K.bookings, all);
  write(FEEDBACK_KEY, fb);
  return made;
}

// =====================================================================
// Stage 20: waits at every branch (for "shorter wait nearby")
// =====================================================================

/** Right now, for one service: how many are waiting and the learned wait at each branch of the bank. Today only. */
export async function getBranchWaits(serviceId: string): Promise<BranchWait[]> {
  await delay();
  await ensureSeed();
  const svc = activeService(serviceId);
  const today = localDate(new Date());
  const all = loadBookings();
  return loadBranches()
    .filter((br) => br.bankId === svc.bankId && br.active)
    .map((br) => {
      const waiting = all.filter((b) => b.branchId === br.id && b.serviceId === svc.id && b.date === today && b.status === "booked" && !b.called).length;
      const probe = { serviceId: svc.id, branchId: br.id } as Booking;
      const w = waitOf(probe, all, waiting, svc.avgMinutes);
      return { branchId: br.id, name: br.name, city: br.city, waiting, estWaitMinutes: w.estWaitMinutes, counters: w.waitModel.counters };
    });
}

// =====================================================================
// Stage 21: no-show prediction data and reminders
// =====================================================================

const FINISHED = new Set(["served", "no_show", "expired"]);
function factsOf(b: Booking, all: Booking[]) {
  const past = b.userId ? all.filter((x) => x.userId === b.userId && x.id !== b.id && FINISHED.has(x.status) && x.date < b.date) : [];
  return {
    hour: Number(b.time.slice(0, 2)),
    weekday: weekdayOf(b.date),
    leadDays: Math.max(0, Math.floor((slotMs(b.date, b.time) - b.createdAt) / 86400000)),
    priority: !!b.priority,
    family: !!b.forPerson,
    pastVisits: past.length,
    pastMissed: past.filter((x) => x.status !== "served").length,
  };
}

/** Manager: the branch's finished visits of the last 8 weeks and today's waiting bookings, as model facts. */
export async function getNoShowData(): Promise<NoShowData> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager"]);
  const all = loadBookings();
  const today = localDate(new Date());
  const from = pastDays(56)[0];
  const mine = all.filter((b) => b.branchId === me.branchId);
  const users = read<StoredUser[]>(K.users, []);
  const services = loadServices();
  const history = mine
    .filter((b) => FINISHED.has(b.status) && b.date >= from && b.date < today && !(b.walkin && b.walkin.name !== "Sample visitor"))
    .map((b) => ({ ...factsOf(b, all), noShow: b.status !== "served", at: slotMs(b.date, b.time) }));
  const live = mine
    .filter((b) => b.status === "booked" && b.date === today && !b.called && !b.walkin)
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((b) => ({
      ...factsOf(b, all),
      bookingId: b.id,
      number: b.number,
      time: b.time,
      name: b.forPerson ? b.forPerson.name : users.find((u) => u.id === b.userId)?.name ?? "—",
      service: services.find((s) => s.id === b.serviceId)?.name ?? { en: "", hi: "", kn: "" },
      reminded: !!b.remindedAt,
    }));
  return { history, today: live };
}

/** Manager or clerk: send a "please come, or cancel so someone else can use the slot" reminder. */
export async function remindBookings(ids: string[]): Promise<number> {
  await delay();
  await ensureSeed();
  const me = requireStaff(["manager", "clerk"]);
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50) throw new ApiError(422, "err.remind_none");
  const all = loadBookings();
  const today = localDate(new Date());
  let sent = 0;
  for (const id of ids) {
    const b = all.find((x) => x.id === id && x.branchId === me.branchId);
    if (!b || b.status !== "booked" || b.date !== today || b.called || b.walkin || b.remindedAt) continue;
    b.remindedAt = Date.now();
    tell(b, {
      en: `Reminder: your token ${b.number} is today at ${b.time}. If you cannot come, please cancel or move it in Q-Tech so someone else can use the slot.`,
      hi: `याद दिलाना: आपका टोकन ${b.number} आज ${b.time} बजे है। न आ सकें तो कृपया Q-Tech में रद्द करें या बदलें, ताकि कोई और यह समय ले सके।`,
      kn: `ನೆನಪು: ನಿಮ್ಮ ಟೋಕನ್ ${b.number} ಇಂದು ${b.time} ಕ್ಕೆ. ಬರಲು ಆಗದಿದ್ದರೆ ದಯವಿಟ್ಟು Q-Tech ನಲ್ಲಿ ರದ್ದು ಮಾಡಿ ಅಥವಾ ಬದಲಿಸಿ, ಬೇರೆಯವರು ಆ ಸಮಯ ಬಳಸಲಿ.`,
    }, true);
    audit(actorOf(me), "queue.remind", { targetId: b.id, detail: { number: b.number }, bankId: me.bankId!, branchId: me.branchId! });
    sent++;
  }
  write(K.bookings, all);
  return sent;
}
