import type { GoldItem, Karat } from "./gold";
export type { GoldItem, Karat };

/** superadmin = runs the whole platform; admin = one bank's administrator; manager / clerk = one branch. */
export type Role = "customer" | "clerk" | "manager" | "admin" | "superadmin";

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  /** Office accounts: the bank (admin, manager, clerk) and branch (manager, clerk) they belong to. */
  bankId?: string;
  branchId?: string;
}

export interface StoredUser extends User {
  passwordHash: string;
  verified: boolean;
  failedLogins: number;
  lockedUntil: number;
  /** Staff only: a disabled account cannot sign in, and its open session ends. */
  disabled?: boolean;
  createdAt?: number;
}

/** A clerk / manager / admin account as the admin or manager sees it. Never includes the password. */
export interface StaffAccount extends User {
  disabled: boolean;
  locked: boolean;
  createdAt: number;
}

export interface Session {
  token: string;
  user: User;
}

export type OtpPurpose = "register" | "reset" | "admin-login" | "staff-login";

/** Government-side roles. They live in a separate account store from customers. */
export type StaffRole = "clerk" | "manager" | "admin" | "superadmin";

/** Session for the admin console (and later the staff console). Separate from the customer session. */
export interface StaffSession {
  token: string;
  user: User;
  realm: "admin" | "staff";
  /** Idle timeout: refreshed on every staff API call. */
  expiresAt: number;
  /** The sign-in before this one (null the first time), shown in the console. */
  lastLoginAt?: number | null;
}

export interface LoginChallenge {
  email: string;
  otp: OtpSent;
}

export interface OtpSent {
  resendAfterSeconds: number;
  expiresInSeconds: number;
}

export interface DemoMessage {
  id: string;
  to: string;
  /** A one-time code ... */
  code?: string;
  /** ... or a notification such as "Your application needs action". */
  text?: L;
  purpose: OtpPurpose | "notice";
  sentAt: number;
  /** Stage 16: also sent by SMS to this (masked) phone number. */
  sms?: string;
}

/** Text in all three languages. Falls back to English if one is empty. */
export interface L {
  en: string;
  hi: string;
  kn: string;
}

export type FileKind = "pdf" | "jpg" | "png";

export interface RequiredDoc {
  id: string;
  name: L;
  instructions: L;
  mandatory: boolean;
  types: FileKind[];
  maxMb: number;
  /** "Any one of" group: docs sharing a group id are alternatives. */
  group?: { id: string; label: L };
  /** On-device AI check: which document this must be, and how strict. checkName=false for a parent's/co-borrower's document. */
  ai?: { kind: AiKind; mode: AiMode; checkName?: boolean };
}

export interface Bank {
  id: string;
  name: L;
  short: string;
  sector: "public" | "private";
  active: boolean;
  /** Rate the bank lends against: rupees per gram of 22 carat gold, set by the bank admin. */
  goldRate?: { perGram: number; at: number; by: string };
  /** Switches the bank admin controls. A missing key means on. */
  features?: Partial<Record<FeatureKey, boolean>>;
}

/** booking = slot booking and tokens; apply = online applications; aiCheck = on-device document check; gold = gold loans;
 *  priority = customers may ask for the priority queue when booking (staff can always give priority at the branch). */
export type FeatureKey = "booking" | "apply" | "aiCheck" | "gold" | "priority";
export const FEATURE_KEYS: FeatureKey[] = ["booking", "apply", "aiCheck", "gold", "priority"];

/** Who the priority (emergency) queue is for. */
export type PriorityKind = "senior" | "disability" | "urgent";
export const PRIORITY_KINDS: PriorityKind[] = ["senior", "disability", "urgent"];

/** When a branch takes appointments. Times are HH:MM; an empty break means no break. */
export interface BranchHours {
  open: string;
  close: string;
  breakFrom: string;
  breakTo: string;
  slotMinutes: number;
  closedDays: number[]; // 0 = Sunday ... 6 = Saturday
  holidays: { date: string; name: string }[];
}

export interface Branch {
  id: string;
  bankId: string;
  name: L;
  city: L;
  address: L;
  active: boolean;
  /** Missing = the default hours (10:00-17:00, break 13:00-14:00, 15-minute slots, closed Sundays). */
  hours?: BranchHours;
}

export interface Service {
  id: string;
  /** Every service belongs to one bank, which writes its document list. */
  bankId: string;
  prefix: string; // token prefix, e.g. "I" -> I-001
  name: L;
  department: L;
  description: L;
  fee: number; // rupees, 0 = free
  processingDays: number;
  avgMinutes: number; // average minutes per token at the counter
  /** Loan against gold: the customer lists the gold, the branch tests and values it. */
  gold?: boolean;
  active: boolean;
  documents: RequiredDoc[];
  /** Goes up by 1 every time the admin publishes a new document list. */
  docVersion: number;
  updatedAt: number; // ms, 0 = starter data
  updatedBy: string;
}

/** Fields the admin edits on the "Service details" form. */
export interface ServiceInput {
  prefix: string;
  name: L;
  department: L;
  description: L;
  fee: number;
  processingDays: number;
  avgMinutes: number;
  gold?: boolean;
}

export interface AdminServiceRow extends Service {
  activeBookings: number;
  totalBookings: number;
}

export type AuditAction =
  | "bank.gold_rate"
  | "bank.feature"
  | "branch.hours"
  | "branch.holiday_add"
  | "branch.holiday_remove"
  | "report.export"
  | "app.appraise"
  | "bank.activate"
  | "bank.deactivate"
  | "branch.create"
  | "branch.activate"
  | "branch.deactivate"
  | "app.submit"
  | "app.resubmit"
  | "app.withdraw"
  | "app.review_start"
  | "app.doc_verify"
  | "app.doc_reject"
  | "app.send_back"
  | "app.forward"
  | "app.approve"
  | "app.reject"
  | "app.return"
  | "queue.call"
  | "queue.serve"
  | "queue.no_show"
  | "queue.skip"
  | "queue.recall"
  | "queue.transfer"
  | "queue.pause"
  | "queue.resume"
  | "queue.priority"
  | "queue.priority_clear"
  | "queue.walkin"
  | "app.aadhaar_blocked"
  | "feedback.complaint"
  | "feedback.reply"
  | "queue.remind"
  | "queue.checkin"
  | "app.reassign"
  | "staff.create"
  | "staff.disable"
  | "staff.enable"
  | "staff.reset"
  | "auth.login"
  | "auth.login_failed"
  | "auth.otp_failed"
  | "auth.locked"
  | "auth.logout"
  | "auth.timeout"
  | "service.create"
  | "service.update"
  | "service.docs"
  | "service.activate"
  | "service.deactivate"
  | "service.delete"
  | "doc.view"
  | "privacy.consent"
  | "audit.verify";

export interface AuditEntry {
  id: string;
  at: number;
  actorId: string;
  actorName: string;
  actorEmail: string;
  actorRole: Role | "unknown";
  action: AuditAction;
  /** Which bank / branch this happened in, so each office sees only its own entries. */
  bankId?: string;
  branchId?: string;
  targetId?: string;
  targetName?: L;
  /** Small facts about the change, e.g. {from: 2, to: 3, added: "PAN card"}. */
  detail?: Record<string, string | number>;
  /** SHA-256 fingerprint linking this entry to the one before it (tamper-evident log). */
  hash?: string;
  /** Offline demo only: the previous entry's fingerprint (the database keeps it in its own column). */
  prevHash?: string;
}

export interface Booking {
  id: string;
  userId: string;
  serviceId: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  number: string;
  branchId: string;
  /** booked = still active (waiting or being served now). */
  status: "booked" | "cancelled" | "expired" | "served" | "no_show";
  createdAt: number;
  /** Set when a clerk calls this token to a counter. by = "" after a transfer: whoever sits at that counter serves it. */
  called?: { counter: number; at: number; by: string };
  finishedAt?: number;
  /** Priority (emergency) queue: called before everyone else. by = who asked for it. */
  priority?: { kind: PriorityKind; by: "customer" | "staff"; at: number };
  /** Missed their turn at this time: back in the queue, after the people who are waiting. */
  skippedAt?: number;
  /** How many times the token was announced again. */
  recalls?: number;
  /** Stage 16: a walk-in token made at the counter for someone without an account (userId is ""). */
  walkin?: { name: string; phone?: string };
  /** Stage 16: the customer scanned the branch QR at the door (or is a walk-in, so already here). */
  arrivedAt?: number;
  /** Stage 16: the "only 2 people left" alert was sent. */
  nearAlertedAt?: number;
  /** Stage 18: booked for a family member. */
  forPerson?: ForPerson;
  /** Stage 21: the branch sent a "please come or cancel" reminder. */
  remindedAt?: number;
}

export type SlotState = "free" | "taken" | "past" | "mine";
export interface SlotInfo {
  time: string;
  state: SlotState;
}

/** Stage 18: who a token is for, when a customer books for a family member. */
export const RELATIONS = ["parent", "spouse", "child", "grandparent", "sibling", "other"] as const;
export type Relation = (typeof RELATIONS)[number];
export interface ForPerson {
  name: string;
  relation: Relation;
  /** 10 digits when stored; shown masked (+91 XXXXXX1234) everywhere else. */
  phone?: string;
}

/** Stage 18: how the wait was worked out (learned from this branch's recent visits). */
export interface WaitModel {
  /** Minutes per person, learned from recent visits (blended with the bank's own figure when there are few). */
  perPerson: number;
  /** Counters serving this service in the last hour. */
  counters: number;
  /** Recent visits the estimate learned from. */
  samples: number;
}

export interface Token {
  id: string;
  number: string;
  serviceId: string;
  service: L;
  date: string;
  time: string;
  peopleAhead: number;
  estWaitMinutes: number;
  qr: string;
  /** The clerk has called this token: go to this counter now. */
  called?: { counter: number; at: number };
  priority?: PriorityKind;
  /** The customer missed their turn and must tell the staff they are back. */
  skipped?: boolean;
  /** Checked in at the branch (scanned the QR at the door). */
  arrived?: boolean;
  /** Stage 18: booked for a family member (phone masked). */
  forPerson?: ForPerson;
  /** Stage 18: how estWaitMinutes was worked out. */
  waitModel?: WaitModel;
  bank: L;
  branch: L;
  bankId: string;
  branchId: string;
}

/** One line on the clerk's counter screen. */
export interface QueueEntry {
  id: string;
  number: string;
  branchId: string;
  date: string;
  time: string;
  serviceId: string;
  service: L;
  citizenName: string;
  /** Stage 18: booked by a relative: the account holder's name, and how they are related. */
  bookedBy?: string;
  relation?: Relation;
  state: "waiting" | "called" | "served" | "no_show";
  counter?: number;
  calledAt?: number;
  priority?: PriorityKind;
  priorityBy?: "customer" | "staff";
  skipped?: boolean;
  recalls?: number;
  /** Stage 16: made at the counter for someone without an account. */
  walkIn?: boolean;
  /** Stage 16: checked in at the branch. */
  arrived?: boolean;
  /** The citizen's application for this service, if they applied online. */
  appId: string | null;
  appNumber: string | null;
  appStatus: AppStatus | null;
}

/** Error shaped like an HTTP error from a real backend. */
export class ApiError extends Error {
  code: number;
  /** i18n key for the user-facing message, e.g. "err.invalid_credentials". */
  key: string;
  vars?: Record<string, string | number>;
  constructor(code: number, key: string, vars?: Record<string, string | number>) {
    super(key);
    this.code = code;
    this.key = key;
    this.vars = vars;
    this.name = "ApiError";
  }
}

// ---------------------------------------------------------------- applications

export type AppStatus =
  | "draft" // being filled in by the citizen
  | "submitted" // waiting for a clerk
  | "under_review" // a clerk is checking it (Stage 4)
  | "action_required" // a clerk rejected some documents; citizen re-uploads only those (Stage 4)
  | "forwarded" // clerk sent it to the manager (Stage 4/5)
  | "approved"
  | "rejected"
  | "withdrawn"; // citizen withdrew it before review

export type Gender = "" | "male" | "female" | "other";

/** Applicant details, the same for every service (like the first page of an official form). */
export interface ApplicantForm {
  fullName: string;
  guardianName: string; // father / mother / guardian
  dob: string; // YYYY-MM-DD
  gender: Gender;
  address: string;
  district: string;
  pincode: string;
  purpose: string;
}

export interface UploadedFile {
  docId: string;
  name: string;
  size: number; // bytes
  mime: string;
  kind: FileKind;
  uploadedAt: number;
  /** Quarter turns the citizen applied in preview, so a sideways photo reaches the clerk upright. */
  rotation: 0 | 90 | 180 | 270;
  /** Result of the on-device AI check, if this document has one. */
  ai?: AiResult;
  /** Stage 18: a second check, on the bank's own computer, that no full Aadhaar number is visible. */
  maskCheck?: { ok: boolean; by: string; at: number };
  /** Stage 18: a full Aadhaar number was found, so the file was deleted. Upload it again. */
  blocked?: boolean;
}

/** The clerk's decision on one document (Stage 4). */
export interface DocCheck {
  status: "pending" | "verified" | "rejected";
  reason?: string;
  by?: string;
  at?: number;
}

export interface AppEvent {
  at: number;
  status: AppStatus;
  by: "citizen" | "clerk" | "manager" | "system";
  note?: string;
  /** Office-only note (e.g. manager returning it to the clerk). Never shown to the citizen. */
  internal?: boolean;
  resubmitted?: boolean;
}

export interface StaffRef {
  id: string;
  name: string;
}

export interface Application {
  id: string;
  /** Official number, given on submission, e.g. QT-2026-000001. Drafts have none. */
  number: string | null;
  userId: string;
  serviceId: string;
  serviceName: L;
  prefix: string;
  /** The bank branch that handles this application. */
  bankId: string;
  branchId: string;
  bankName: L;
  branchName: L;
  /** Copy of the admin's list. A draft follows the latest version; once submitted it is frozen. */
  docVersion: number;
  documents: RequiredDoc[];
  form: ApplicantForm;
  files: Record<string, UploadedFile>;
  checks: Record<string, DocCheck>;
  status: AppStatus;
  createdAt: number;
  updatedAt: number;
  submittedAt: number | null;
  history: AppEvent[];
  /** Set when the office changed the list while this was a draft. */
  listNotice?: { at: number; removed: string[] };
  /** Office side (never sent to the citizen): who is reviewing, and the clerk's recommendation. */
  reviewer?: StaffRef;
  recommendation?: { decision: "approve" | "reject"; note: string; by: StaffRef; at: number };
  /** The manager's final decision. The note is shown to the citizen. */
  decision?: { decision: "approve" | "reject"; note: string; by: StaffRef; at: number };
  /** The clerk's message when sending it back for corrections. Shown to the citizen. */
  citizenMessage?: string;
  /** Gold loans: what the customer says they will bring (editable while a draft). */
  gold?: GoldItem[];
  /** Gold loans: the branch's test of the gold, done in front of the customer. Shown to the customer. */
  appraisal?: Appraisal;
}

export interface Appraisal {
  grossGrams: number;
  netGrams: number; // after stones, wax and other deductions
  karat: Karat;
  deductions: string; // what was taken off and why, explained to the customer
  rate: number; // ₹ per gram of 22 carat on the day
  value: number;
  loan: number; // most that can be lent (RBI loan-to-value slabs)
  ltv: number;
  by?: StaffRef; // removed before it reaches the customer
  at: number;
}

/** What the office sees in its lists and review screen. */
export interface StaffApplication extends Application {
  applicant: { name: string; email: string; phone: string };
}

export interface StaffOverview {
  waitingReview: number;
  inReview: number;
  actionNeeded: number;
  awaitingDecision: number;
  approvedToday: number;
  rejectedToday: number;
  queueWaiting: number;
  servedToday: number;
}

/** What anyone can see with the application number + registered mobile. No personal data, no files. */
export interface TrackInfo {
  number: string;
  serviceName: L;
  bankName: L;
  branchName: L;
  status: AppStatus;
  submittedAt: number;
  history: AppEvent[];
}

// ---------------------------------------------------------------- AI document check

/** Kinds of document the on-device checker can recognise. */
export type AiKind =
  | "pan"
  | "aadhaar"
  | "voter"
  | "passport"
  | "dl"
  | "photo"
  | "salary_slip"
  | "bank_statement"
  | "utility_bill"
  | "itr"
  | "form16"
  | "form60"
  | "admission"
  | "marksheet"
  | "property"
  | "gold_bill";

/** strict = a wrong or unreadable document is refused at upload. advisory = accepted, flagged for the clerk. */
export type AiMode = "strict" | "advisory";

export interface AiResult {
  expected: AiKind;
  verdict: "match" | "mismatch" | "unreadable";
  detected: AiKind | "unknown";
  /** Masked, e.g. XXXXXX234F or XXXX XXXX 1234. The full number is never stored. */
  number?: string;
  /** Applicant's name found on the document? null = could not tell. */
  nameMatch?: boolean | null;
  /** i18n keys explaining the result. */
  findings: string[];
  engine: "ocr" | "pdf-text" | "image";
  ms: number;
  checkedAt: number;
  /** Aadhaar only: the first 8 digits were blacked out on the device before upload. */
  masked?: boolean;
}

/** The privacy notice the customer agreed to before their first upload. */
export interface Consent {
  version: number;
  at: number;
}

/** One time a member of staff opened one of the customer's documents. */
export interface DocView {
  at: number;
  /** Role only: customers never see staff names (the bank's own log has them). */
  role: Role | "unknown";
  docId: string;
}

/** Result of walking the audit log's hash chain. */
export interface AuditCheck {
  ok: boolean;
  checked: number;
  lastHash?: string;
  at?: number;
  brokenAt?: { id: string; at: number; action: string };
}

/** Day-by-day numbers for the reports page, already limited to what the signed-in person may see. */
export interface Report {
  days: string[]; // YYYY-MM-DD, oldest first
  tokens: { served: number; noShow: number; cancelled: number; waiting: number }[];
  apps: { submitted: number; approved: number; rejected: number }[];
  byService: { id: string; name: L; bank: string; tokens: number; apps: number; approved: number }[];
  byHour: { hour: number; n: number }[]; // tokens by hour of day, over the whole period
  totals: { tokens: number; served: number; noShow: number; submitted: number; approved: number; rejected: number };
}
export type ExportKind = "applications" | "tokens" | "audit";

/** A counter the staff closed for now (tea break, system problem ...). */
export interface CounterPause {
  counter: number;
  at: number;
  by: string;
}

/** What the branch's public screen shows. Token numbers only: no names, no services. */
export interface Board {
  bankName: L;
  branchName: L;
  date: string;
  serving: { number: string; counter: number; priority: boolean; calledAt: number; recalls: number }[];
  next: { number: string; priority: boolean }[];
  waiting: number;
  paused: number[];
  /** Stage 16: today's check-in code for the QR at the door (changes every day). */
  checkinCode?: string;
}

/** Stage 16: what the clerk prints for a walk-in customer. */
export interface WalkInSlip {
  entry: QueueEntry;
  peopleAhead: number;
  estWaitMinutes: number;
}

// ---------------------------------------------------------------- Stage 19: feedback, complaints, insights
/** One rating after a visit. A complaint (asked for, or 1-2 stars) waits for the branch manager's answer. */
export interface FeedbackItem {
  id: string;
  bookingId: string;
  number: string;
  service: L;
  branch: L;
  branchId: string;
  date: string;
  counter: number | null;
  /** Who served them (staff view only). */
  clerkName?: string;
  /** The customer's name (staff view only). */
  citizenName?: string;
  stars: number;
  comment: string;
  complaint: boolean;
  /** "none" = just a rating; complaints are "open" until the manager resolves them. */
  status: "none" | "open" | "resolved";
  reply?: string;
  repliedBy?: string;
  repliedAt?: number;
  resolvedAt?: number;
  createdAt: number;
  /** An open complaint older than 3 days: the bank's admin sees it too. */
  escalated?: boolean;
}

/** The latest visit the customer has not rated yet (within 7 days). */
export interface PendingFeedback {
  bookingId: string;
  number: string;
  service: L;
  branch: L;
  date: string;
  counter: number | null;
}

/** Stage 19: what the branch's own history says (manager's Insights page). */
export interface BranchInsights {
  days: number;
  visits: number;
  hours: number[];
  /** Average visits per weekday (0 = Monday … 5 = Saturday) and hour, same order as `hours`. */
  heat: number[][];
  /** Average minutes from the slot time to being called, by hour. */
  waitByHour: { hour: number; minutes: number; n: number }[];
  counters: { counter: number; served: number; medianMinutes: number | null; stars: number | null; ratings: number }[];
  services: { id: string; name: L; served: number; noShowRate: number; medianMinutes: number | null }[];
  rating: { average: number | null; count: number; open: number; escalated: number };
  peak: { weekday: number; hour: number } | null;
  /** Today's remaining hours where history says more counters are needed than are open now. */
  tips: { hour: number; expected: number; needed: number; open: number }[];
}

/** For customers: how busy each hour usually is at a branch (0 quiet, 1 normal, 2 busy), by weekday. */
export interface BestTimes {
  hours: number[];
  levels: number[][];
}

/** Stage 20: the wait right now at one branch, for one service. */
export interface BranchWait {
  branchId: string;
  name: L;
  city: L;
  waiting: number;
  estWaitMinutes: number;
  counters: number;
}

/** Stage 21: the facts the no-show model uses, for past visits (with the outcome) and today's bookings. */
export interface NoShowData {
  history: import("./noshow").NoShowRow[];
  today: (import("./noshow").NoShowFacts & { bookingId: string; number: string; time: string; name: string; service: L; reminded: boolean })[];
}
