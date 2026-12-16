# Q-Tech — bank services in one place (customer site, staff console, admin console, installable app)

Choose a bank and branch, see exactly which documents it asks for, apply online with the documents
checked on your own phone as you upload them, book a slot and skip the queue.

React + Vite + Tailwind CSS v3 (PostCSS, so it works on any Windows PC).
Two ways to run, same screens:
- **With the real backend (Supabase)**: one shared database, so every phone and computer sees the same tokens,
  applications and messages. Set it up once: see *Backend (Supabase)* below.
- **Offline demo** (no setup): everything stays in this browser (localStorage, files in IndexedDB).

> **Student project.** Bank names are shown so customers can pick their bank. Q-Tech uses **no bank logos,
> colours or look-alike pages**, uses made-up demo branch addresses, and is not run by or connected to any bank.

## Look

"Seva": a calm, official public-service look. Deep navy (`#13294b`) for trust, saffron (`#f08a24`) for "this is you / act
here", India green (`#0f7a3d`) for "done / safe", on light grey (`#f5f6f8`). A thin tricolour strip tops every page and
navy panels carry a faint dotted lattice (`.jaali`). The home page opens with a street scene: a pillared bank and people
walking in line toward it (you are the saffron one; the motion stops when the device asks for reduced motion). Type is
Noto Sans (self-hosted, with Noto Devanagari and Kannada). No national emblem or government wording is used: Q-Tech is
a student project, not a government site. Colours live in `tailwind.config.cjs`, so the whole app re-themes from there.

## Run it
```bash
npm install
npm run dev        # for testing and changes: http://localhost:5173
npm run app        # the real app build (installable, works offline): http://localhost:5173
```
Keep this folder OUTSIDE OneDrive (for example `C:\projects\qtech`).
Opening an old Stage 5 copy's data: the app notices the old data and starts fresh with the bank data.

## Backend (Supabase)
All the rules run **inside the database** (PostgreSQL functions), not in the browser: sign-in and sessions, roles,
the four-eyes rule, slots, gold loan limits, feature switches, the audit log. The browser only carries requests.
The tables live in a private schema (`qt`) the public API cannot reach; the app calls one function,
`public.qt_api`, which checks the session and role first. Passwords are stored as bcrypt hashes; sessions as hashes
of random tokens; uploaded documents are stored in the database, encrypted (see *Keeping documents safe* below).

**Set up (once, about 10 minutes, free plan):**
1. Create a project at supabase.com (region: Mumbai or Singapore). Keep the database password to yourself.
2. Open **SQL Editor**, paste all of `supabase/qtech.sql`, press **Run**. It creates the tables, rules and the demo
   banks, services and accounts (same as the offline demo). Running it again later is safe: it keeps your data.
3. In **Project Settings → API Keys** copy the **Project URL** and the **Publishable key** (`sb_publishable_...`;
   older projects: the *anon public* key). Copy `.env.example` to `.env` and fill in both.
   Never put the *secret* / *service_role* key or the database password in the app.
4. `npm run dev` again. The app now uses the shared database (the "Reset demo data" button disappears).

**Put it online** (so friends can open it on their phones): `npm run build`, then drag the `dist` folder onto
app.netlify.com/drop. The two values from `.env` are built into the app, so build after filling `.env`.
The site link is `https`, so it can be installed from the browser too.

**Email codes (needed with the real backend, free):** codes for sign-up, password reset and staff / admin
sign-in, and notices ("your turn", "approved" ...) are emailed by **Brevo** (free plan: 300 emails a day),
straight from the database (Supabase's `pg_net`). Nothing is shown on screen.
1. Make a free account at brevo.com. Under **Senders**, add your Gmail and click the link Brevo emails you.
2. Under **SMTP & API → API keys**, create a key (starts with `xkeysib-`). Keep it to yourself.
3. In the Supabase **SQL Editor** run (your key, your Gmail):
   `select qt.setup_mail('xkeysib-...', 'you@gmail.com');`
4. Test: `select qt.mail_test('you@gmail.com');` and check the inbox and the **Spam** folder (mark it *Not spam*).
   If nothing arrives: `select status_code, content from net._http_response order by id desc limit 1;`
   (201 = sent, 401 = wrong key, 400 = sender not verified).
- The demo accounts use made-up addresses (`@qtech.in`, `@demo.com`), so their codes and notices go to the
  Gmail you gave in step 3, with a line saying which account they are for. New staff with real emails get their own.
- Limits: 5 codes an hour to one address, 15 an hour from one browser.
- Until step 3 is done, sign-up, password reset and staff sign-in are refused with a clear message.

**Keeping documents safe (Stage 12, `supabase/009_secure.sql`):**
- **Encrypted at rest:** every uploaded file is encrypted with AES-256 (pgcrypto) before it is stored. The key is
  32 random bytes made by the database itself and kept in **Supabase Vault**; nobody types it, and it is not in the
  code or in the files table. A copied table or backup shows only scrambled bytes. Files from before Stage 12 are
  encrypted when you run the new `qtech.sql`. Vault is on by default; if the SQL Editor says it is not available,
  turn it on under **Database → Extensions** (search "vault") and run `qtech.sql` again.
- **Aadhaar number hidden on the phone:** before an Aadhaar card is uploaded, the phone finds the 12-digit number
  (with its checksum) and writes `XXXX XXXX` over the first 8 digits, like UIDAI's own masked Aadhaar. A PDF becomes
  one picture of all its pages (up to 4). Only the last 4 digits ever reach the server. The server refuses an
  Aadhaar upload that does not say it was masked (a modified app could still lie: a real bank would also check on
  the server or use UIDAI's offline verification).
- **Privacy notice:** customers agree once before their first upload (who sees the files, encryption, masking, the
  view log). The server refuses uploads until they have.
- **Who opened my documents:** every time staff open a file it is recorded (once per person per file per
  10 minutes). The customer sees the role and time (never staff names) on the application page.
- **Watermark:** staff see each document with their own name, email and the time written across it, and
  right-click is off, so a screenshot shows who took it.
- **Tamper-evident audit log:** each entry stores a SHA-256 fingerprint of itself plus the previous entry's
  fingerprint (a hash chain). The database refuses to change or delete entries, and the super-admin's
  **Check the log** button (Audit log page) walks the chain and shows the first entry that does not fit.
- **Browser security headers** (`public/_headers`, applied by Netlify): Content-Security-Policy (only this site's own
  scripts, connections only to Supabase), no framing by other sites, HTTPS only, no referrer.
- What a real bank would add: keys in a hardware security module (HSM) and an Aadhaar Data Vault as UIDAI requires,
  and UIDAI's own verification services. Those need a licence, so they are out of scope here.
- The offline demo (no `.env`) keeps files in the browser itself, not encrypted; it is for trying the app only.

**Good to know:**
- Uploaded files are stored in the database (free plan: 500 MB in all). Keep test documents small.
- The document check still runs on the customer's phone; the server checks its result and the bank's rule but does
  not read the file again itself.
- Free Supabase projects pause after a week without use; open the dashboard and press *Restore* if that happens.
- If you change `src/lib/seed.ts`, rebuild the SQL with `npm run db:sql`.
- **Updating to a newer version:** paste the new `supabase/qtech.sql` into the SQL Editor and Run it again. It adds
  what is new and keeps all your data.

## Banks, branches and services
- 6 banks: **SBI, PNB, Canara Bank** (public sector), **HDFC Bank, ICICI Bank, Axis Bank** (private sector).
- Each bank has 2 demo branches (Vijayanagar and Jayanagar, Bengaluru) and 6 services:
  savings account opening, KYC update (Re-KYC), personal loan, home loan, education loan, gold loan.
- Document lists follow the RBI KYC rules and the banks' own pages (see Sources):
  - **Identity & address proof (OVD), any one of:** Aadhaar, passport, driving licence, voter ID, NREGA job card, NPR letter.
  - **PAN or Form 60** (Form 60 only if you have no PAN).
  - Passport-size photo; a utility bill under 2 months old if your ID shows an old address.
  - Personal loan: salary slips + bank statement (HDFC: 2 slips, 3 months, from HDFC's page; others: 3 slips, 6 months).
  - Home loan: adds Form 16, ITR (2 years), sale agreement, building plan, NOC.
  - Education loan: admission letter, fee schedule, marksheets, co-borrower (parent) PAN and income proof.
  - Gold loan: ID, PAN or Form 60, photo, and proof the gold is yours (purchase bill, or a signed ownership declaration); income proof only above ₹2.5 lakh.
- Bank admins can change any list in the admin console; customers always see the published version.

## Gold loan (the gold itself can't go online, so the app handles everything around it)
Follows the RBI (Lending Against Gold and Silver Collateral) Directions, 2025, in force from 1 April 2026, and SBI's gold loan page.
1. **Online:** the customer uploads KYC and lists the gold they will bring (ornaments 22/20/18 carat, bank-sold coins 24/22;
   no bars or biscuits; at most 1 kg of ornaments and 50 g of coins per person). They see an **estimate**:
   weight × purity × the bank's gold rate, lending up to **85% of the value up to ₹2.5 lakh, 80% up to ₹5 lakh, 75% above**.
2. **Book a visit** to the chosen branch and bring the gold.
3. **At the branch** the clerk tests and weighs it in front of the customer and records gross weight, net weight, purity and the
   reason for any deduction (e.g. stones); the app works out the value and the loan allowed. Approval cannot be recommended before this.
4. **Manager approves.** The customer sees the test result and the deduction reason (not the clerk's name).
- Each bank admin sets the bank's **gold rate** (₹ per gram, 22K) on *Banks & branches*; changes are audit-logged.
  The demo starts at ₹13,000/g (22K was about ₹13,160/g in Bengaluru on 7 Nov 2026). Real banks use the lower of the
  30-day average and the previous day's price.
- Not built (would need a real backend): disbursal to the account, interest, repayment and release of the gold within 7 working days.

## Demo documents (for testing uploads)
`public/demo-documents/` has a test file for **every document of every service**, plus files that are wrong on purpose.
Open **/demo-documents/index.html** on your site (link at the bottom of every page), also from your phone.
- Plain text cards and pages marked **SPECIMEN**, with made-up numbers and the name *Demo Customer*: log in as `customer@demo.com`
  so the name check matches. They do not look like the real cards and are not real documents.
- `npm run demo-docs` makes them again; `npm run test:docs` runs the app's own checker on each one in a real browser
  (right slot: accepted; wrong slot: refused or flagged).
- They are for testing only: delete the folder before any real use.

## AI document checker (on the device, free)
When a customer uploads an ID, their own phone or computer reads it before it is sent:
- **Pictures** are read with Tesseract OCR (runs in the browser; the files are in `public/ocr`, copied by `npm run dev/build/app`).
  **PDFs** use their text layer, or page 1 is drawn and read if it is a scan.
- It recognises PAN, Aadhaar, voter ID, passport (including the MRZ line), driving licence, photo, salary slip,
  bank statement, utility bill, ITR, Form 16, Form 60, admission letter, marksheet and property papers,
  using keywords plus number patterns (PAN `ABCDE1234F`, Aadhaar 12 digits with its Verhoeff check digit, and so on),
  and allows for common OCR mistakes (O/0, I/1/l, S/5, B/8).
- **Wrong document in the slot** (e.g. Aadhaar uploaded as PAN): refused with *"Wrong document: this looks like Aadhaar card.
  Please upload your PAN card."* Nothing is stored.
- It also checks the applicant's name is on the document, flags a company PAN (4th letter not P),
  and for the photo slot refuses scanned documents and text-heavy pictures.
- Each document is set by the bank admin to **Refuse the upload** (strict: PAN, Aadhaar, passport, DL, voter ID, photo)
  or **Accept, flag for the clerk** (advisory: salary slips, statements, bills, loan papers).
- Document numbers are **masked** (`XXXXXX234F`, `XXXX XXXX 0124`) before anything is saved.
- The clerk sees each result and can **Verify all auto-confirmed** documents in one click; they still decide.
- Limits: it reads layouts and words, so it can tell *which* document it is, not whether it is genuine.
  A real server must re-run the check (a browser can be tampered with); that comes with the real backend.

## Sign-in portal and official pages (Stage 13)
- **Three separate sites, like a real bank:** the customer site (`/`, sign-in at `#/login`), **Q-Tech Branch
  Operations** for clerks and managers at **`/staff`**, and **Q-Tech Administration** at **`/admin`**
  (e.g. `https://your-site.netlify.app/staff`). The customer site never links to the staff or admin sites; staff
  are given their address. The office sites have their own dark, restricted look ("RESTRICTED SYSTEM" ribbon), and
  staff and admins sign in with password + emailed code under an "Authorised use only" notice.
- **Office consoles:** side menu (wide screens), the bank and branch you work for, **Last sign-in** time (so staff
  can spot a sign-in that was not theirs), and **automatic sign-out after 15 minutes** without activity, with a
  one-minute "Are you still there?" warning. (Background refreshes of lists do not count as activity.)
- **Policy pages**, open to everyone, in en / hi / kn: Privacy policy (`#/privacy`), Terms of use (`#/terms`),
  Security (`#/security`), Contact & grievance (`#/contact`). Linked from every footer.
- Q-Tech's own logo (a "Q" with a short queue for a tail). Bank names stay text only, no bank logos.

## Customer site (`http://localhost:5173`)
- **Sign in first:** a visitor sees only the sign-in, create-account and forgot-password pages. Every other page
  (home, services, documents, booking, tracking) opens after signing in, and then goes to the page asked for.
  The waiting-hall display board (`#/board`) stays open without signing in; it shows token numbers only.
- Register (always creates a customer), email OTP, login, logout, forgot password, profile edit. Lands on the home screen.
- English / Hindi / Kannada on every screen, dark mode, both remembered.
- **Home**: choose your bank. **Services**: bank chips, category chips (Accounts / KYC / Loans), search (also by bank name).
- **Check documents**: bank → service → the exact numbered checklist; "any one of" groups count once; auto-checked documents are tagged; print.
- **Book a slot**: bank → service → branch → date (next 7 working days) → 15-minute slot. Slots and token numbers are per branch.
  Token: QR code, bank and branch, people ahead, estimated wait, "It's your turn! Counter N". Reschedule (same branch) or cancel.
- **Apply online, step by step**: choose the branch, then a guided form with a progress bar: 1 Applicant details
  (saved automatically) → 2 Your gold (gold loans only) → 3 Upload documents → 4 Review and submit. *Next* checks the
  step first and says what is missing; *Back*, the stepper and *Edit* on the review page go back without losing
  anything; reloading keeps you on the same step. Upload step: one upload card per document
  (Upload opens the phone's Gallery/Camera/Files or the computer's file explorer; type, size and real content checked;
  AI check; preview with zoom/rotate; replace; delete), declaration, submit → number `QT-2026-000001`.
- **My applications** and **Track application** (number + registered mobile; status, bank and branch only).

## Staff console (`/staff`) — branch clerks and managers, its own site, not linked from the customer site
- Password + OTP, lockout, 30-minute idle sign-out. Each browser tab has its own staff sign-in.
- Everyone works **only on their own branch**: another branch's or bank's queue and applications do not exist for them.
- **Clerk:** Counter (call next, served, no-show, call again, skip, send to another counter, pause the counter,
  give or remove priority, call a particular token) and application review (verify / reject with reasons,
  AI results, verify all auto-confirmed, send back to the customer, forward to the manager).
- **Manager:** overview, final decisions (approve / reject / return to the clerk), reassign a review to another clerk
  (or back to the queue), pause a counter, the branch's clerk accounts, reports, the branch audit log.
- **Nobody approves their own work:** whoever reviewed an application cannot decide it.

## Queue at the branch (Stage 9)
- **Priority queue** for senior citizens, persons with disabilities and urgent cases. Customers book it in the
  **Emergency / Priority** section (`#/priority`, in the top menu and on the home page), which lists every bank:
  pick the reason, the bank, branch and service, and the earliest free time is chosen for you. A bank whose admin
  has switched online priority off is shown as "Ask at the branch". Book a Slot links to this section. Staff can
  still give or remove priority at the branch.
  *Call next* takes priority tokens first, then by slot time.
- **Missed turn:** *Not here: skip* puts the token back at the end of the queue and frees the counter; the customer
  is told to speak to the staff, and the clerk uses *Call* on their row when they are back.
- **Call again** (up to 5 times), **send to another counter** (the clerk there serves it), **pause a counter**
  (nobody is called to it; lasts for the day).
- **Display board** for a TV in the waiting hall: `#/board?branch=<branch id>` (button *Open display board* on the
  counter page). Big token numbers and counters, next tokens, closed counters, clock, in the chosen language.
  No names or services. It refreshes itself every few seconds; with the Supabase backend it works on any screen.
- Every queue action is in the audit log.

## Admin console (`/admin`) — bank admins and the platform super-admin, its own site
- **Bank admin:** their bank's services and document lists (with AI-check settings per document), branches
  (add, switch off/on), managers and clerks, the bank's audit log.
- **Super-admin:** every bank — switch a whole bank off/on, add bank admins, see everything in the audit log.
- Switched-off banks, branches and services disappear for customers; nothing is deleted.
- Everything is in the audit log: sign-ins, failures, lockouts, every change, every review step, with who, when, bank and branch.
- All rules are enforced by the data layer (the Supabase database functions, or `src/lib/api.mock.ts` offline) with 401 / 403 / 404 / 409 / 422, not just hidden on screen.

## Admin control (bank admin and super-admin, on *Banks & branches*)
- **Feature switches per bank:** slot booking and tokens, online applications, automatic document check, gold loans,
  online priority-queue requests.
  A switched-off feature is refused in `api.ts` (not just hidden): no slots, no new applications, gold services hidden,
  or uploads accepted without the on-device check for clerks to check by hand.
- **Branch timings:** opening and closing time, optional break, slot length (10/15/20/30 minutes), weekly closed days.
  The booking page shows exactly these slots and open days, per branch. Tokens already booked stay valid.
- **Holidays:** closing a branch for a day cancels that day's tokens and sends each customer a message with the reason.
- **Reports** (manager: own branch; bank admin: own bank; super-admin: all): totals, tokens per day (served / no-show),
  applications per day, tokens by hour, busiest services, the same numbers as a table, for the last 7 or 30 days.
- **Downloads:** applications, tokens and the audit log as CSV for Excel or Google Sheets. No phone numbers, addresses
  or files; every download is written to the audit log.

## Demo accounts (office sign-ins need a code after the password: by email with Supabase, in the orange **Demo inbox** in the offline demo)
| Who | Where | Email | Password |
|---|---|---|---|
| Customer | site | `customer@demo.com` | `Demo@1234` |
| Platform super-admin | `#/admin` | `super@qtech.in` | `Super@1234` |
| Bank admin (one per bank) | `#/admin` | `admin.sbi@qtech.in`, `admin.hdfc@qtech.in`, … (`pnb`, `canara`, `icici`, `axis`) | `Admin@1234` |
| Branch manager | `#/staff` | `manager.sbi-vjn@qtech.in`, `manager.sbi-jng@qtech.in`, `manager.hdfc-vjn@qtech.in`, … | `Manager@1234` |
| Branch clerk | `#/staff` | `clerk.sbi-vjn@qtech.in`, `clerk2.sbi-vjn@qtech.in`, `clerk.hdfc-jng@qtech.in`, … | `Clerk@1234` |

Branch ids are `<bank>-vjn` (Vijayanagar) and `<bank>-jng` (Jayanagar).
Add `?dev=1` to the address to show a **Reset demo data** button in the footer.

## Where things are
- `src/lib/api.ts` — what every screen imports; picks the backend once at start (Supabase if `.env` is filled in)
- `src/lib/api.remote.ts` — talks to Supabase (`public.qt_api`); keeps only session tokens in the browser
- `src/lib/api.mock.ts` — the offline demo's data layer; who-can-do-what list at the top
- `supabase/001…009_*.sql` — the backend: tables, the one API door and sign-in, catalog, booking, applications,
  office side, starter data, email, and document safety (encryption, view log, hash-chained audit log). `supabase/qtech.sql` = all of them in one file (built by `npm run db:sql`)
- `src/lib/seed.ts` — banks, branches, services and document lists
- `src/lib/docRules.ts` — the document recognition rules (pure, tested); `src/lib/docAi.ts` — OCR / PDF reading in the browser,
  and Aadhaar masking; `src/lib/aadhaarMask.ts` — finds where the Aadhaar number is on the page (pure, tested)
- `src/components/Privacy.tsx` — privacy notice and panel; `public/_headers` — browser security headers
- `src/lib/i18n*.ts` — all text in en / hi / kn
- `src/admin`, `src/staff`, `src/pages`, `src/components` — screens
- `public/manifest.webmanifest`, `public/sw.js`, `public/icons` — installable app

## Tests
```bash
npm test           # data-layer checks (banks, admin, applications, staff, AI rules, gold, control, queue,
                   # document safety) + translation completeness
npm run test:e2e   # click-through checks in a real headless browser, including real OCR on specimen documents
npm run test:docs  # the on-device checker on every demo document
                   # First time only: npx playwright install chromium
```
Test documents are plain text cards marked SPECIMEN with made-up numbers.

**Testing the backend** (for developers; needs PostgreSQL 15+ on your computer, no Supabase account):
```bash
npm run test:pg          # the same data checks against a fresh database built from supabase/qtech.sql,
                         # plus security checks (tables unreachable, made-up tokens, two people booking one slot)
npm run test:e2e:remote  # separate browsers for customer, clerk, manager and the branch TV, sharing only the database
```
They expect Postgres on the socket `/tmp/pgsock`, port 54329, user `postgres` (change with QT_PG_HOST / QT_PG_PORT / QT_PG_USER).

## Stage 16: walk-ins, check-in at the door, SMS alerts

- **Walk-in tokens.** The clerk presses **Walk-in token** on the Counter page, types the name (and, if the person has one, a
  mobile number) and prints a small slip. Walk-ins need no account. They are already at the branch, so they count as
  "here" straight away.
- **Check-in at the door.** The branch screen (`#/board?branch=...`) shows a QR code with today's code (it changes every
  day). A customer with a booking scans it on arrival. Inside each queue group (priority, regular, missed turn), people
  who are here are called before people who have not arrived yet, so a late customer no longer holds up the line. The
  counter shows a green **Here** badge. Someone who misses their turn has to check in again.
- **SMS alerts.** "It is your turn", "your turn is close (2 or fewer ahead)" and the walk-in slip also go by SMS. Turn it
  on once in the Supabase SQL Editor, after email is set up (it uses the same Brevo key; Brevo SMS needs credits, and
  India may need the sender name approved):

  ```sql
  select qt.setup_sms('QTECH');          -- sender name, 3 to 11 letters
  select qt.sms_test('9876543210');      -- 10-digit mobile number
  ```
  Until then the same messages go by email and appear in the account's messages. At most 10 SMS an hour go to one
  number. Phone numbers are always shown masked (`+91 XXXXXX1234`).
- **Honest limits.** The check-in code is shown on a public screen, so someone could photograph it and check in from
  outside; the daily change limits this. SMS delivery depends on Brevo and the Indian DLT rules for sender names.

## Stage 18: family booking, learned wait time, one-tap reschedule, second Aadhaar check

- **Book for a family member.** On the booking and priority pages, tick "This token is for someone else" and give their
  name, how they are related, and (optional) their mobile number. Their name is on the counter screen ("Booked by ...").
  They get the token, the "close" alert and the "your turn" call by SMS on their own phone. One live token per account
  still applies.
- **Learned wait time (the AI/ML part).** Minutes per person = the median of the branch's last 50 visits for that service
  (from "called" to "finished"), blended with the bank's own figure when there are few visits:
  `(n x median + 5 x bank figure) / (n + 5)`. This is a shrinkage estimate: with no history it uses the bank's figure,
  and it trusts the data more as visits add up. The median keeps one very slow visit from skewing it. The total is divided
  by the counters that served this service in the last hour. The token card says what the estimate is based on.
- **Reschedule in one tap.** "Reschedule" on the token card lists the next six free times at the same branch. One tap moves
  the token; "More dates and times" opens the full page. Moving resets check-in and alerts, and sends an SMS.
- **Second Aadhaar check.** When a clerk or manager opens an Aadhaar file, their own computer reads the stored picture
  again (the same OCR and Verhoeff check) before showing it. If a full 12-digit number is still visible, the server deletes
  the file, marks it "upload again", tells the customer and writes it to the audit log. Also, an Aadhaar card uploaded
  in any other slot (for example as address proof) must now be masked too.
- **Honest limits.** The second check runs on the bank's computer, not inside the database (PostgreSQL cannot read
  pictures). A tampered staff browser could skip it, but staff are signed in, audited and the bank's own people. A true
  server-side check would need an OCR service (for example a Supabase Edge Function).

## Stage 19: feedback and complaints, branch insights, best time to visit

- **Rate your visit.** After being served, the dashboard asks "How was your visit?" (1 to 5 stars). 1 or 2 stars, or
  ticking "I want the branch manager to look into this", opens a complaint (a few words are required). The customer sees
  it under "My complaints" with the branch's reply.
- **Complaints for the manager.** Staff console > Feedback: open complaints with the customer, token, counter and who
  served them. "Send reply" or "Send and close"; the customer is told each time. An open complaint older than 3 days is
  marked "Over 3 days" and also shows for the bank's admin (Admin console > Complaints). Complaints and replies are in
  the audit log.
- **Insights (manager).** Staff console > Insights, from the branch's own visits over 4 or 8 weeks: a heat map of visits
  by weekday and hour, the busiest time, the average wait after the booked time by hour, each counter's served count,
  typical minutes and rating, each service's typical minutes and no-show rate, and "later today" tips: expected visits in
  an hour x typical minutes / 60 = counters needed, compared with the counters open now.
- **Best time to visit (customers).** On the booking page, once a branch has enough history (30+ visits in 8 weeks),
  each hour of the chosen day is marked Quiet, Normal or Busy (the lowest, middle and highest third of that branch's
  hours).
- **Sample history for a presentation.** In the offline demo, the manager's Insights page offers "Add 4 weeks of sample
  visits (demo only)". With the real database, run `select qt.demo_history('sbi-vjn');` once in the SQL Editor. The sample
  visits are named "Sample visitor" so they cannot be mistaken for real ones.

## Sources
- RBI, KYC FAQs (officially valid documents, PAN / Form 60, utility bills, periodic updation): https://rbi.org.in/scripts/FAQDisplay.aspx?Id=173
- SBI, savings bank account: https://sbi.co.in/portal/web/customer-care/savings-bank-account
- HDFC Bank, personal loan for salaried: https://www.hdfc.bank.in/personal-loan/loan-for-salaried
- Canara Bank, Vidya Turant education loan: https://www.canarabank.bank.in/vidya-turant
- Home loan documents (money9): https://www.money9.com/news/banking/what-are-the-documents-needed-for-applying-for-home-loan-check-here-52092.html
- SBI personal gold loans: https://sbi.bank.in/web/personal-banking/loans/gold-loan/personal-gold-loans
- RBI gold and silver collateral directions, 2025 (summary by KSK): https://ksandk.com/newsletter/rbi-guidelines-gold-and-silver-collateral/
- 22K gold rate in Bengaluru, 7 Nov 2026 (The Hans India): https://www.thehansindia.com/business/market-compass/gold-and-silver-rates-today-7-nov-stable-in-bengaluru-and-chennai-check-gold-prices-of-18k-22k-24k-1140084

## Stage 20: Ask Q-Tech, what to bring, shorter wait nearby

- **Ask Q-Tech** (round button, bottom right, on every customer page and on the sign-in page). A small help chat in English, Hindi and Kannada. It answers by the script you type in. It knows the documents and fee for each service (it finds the service in the bank's own list, your bank first), your token and your applications (after sign-in), and booking, moving, priority, Aadhaar safety, branch hours, complaints, check-in and booking for family. It runs in the browser (`src/lib/assistant.ts`): a keyword intent model with a service matcher. Nothing typed is sent to any outside AI service.
- **What to bring** on the token card. The service's document list, with "any one of" groups and optional items marked. Tick items as you pack; ticks are kept on the phone for that booking. Documents already uploaded in an application are marked "bring the original".
- **Shorter wait nearby** on the token card. For today's token, Q-Tech compares the learned wait at every branch of the same bank (`get_branch_waits`). If another branch is at least 15 minutes shorter, it offers a one-tap move to a free time there today. `reschedule_booking` now takes an optional `branchId` (same bank only).
- SQL: `supabase/013_stage20.sql`. Tests: `tests/assistant.test.ts`, `tests/stage20.test.ts` (both backends), `tests/e2e12.mjs`.

## Stage 21: what-if counters, no-show prediction, loan eligibility check

- **What if… (manager, Insights).** Pick a weekday and hour: the branch's usual visitors per hour and minutes per visit are
  filled in (both can be changed). An M/M/c queueing model (Erlang C) shows, for 1 to 5 counters, how busy the counters
  are, the average wait and the chance of waiting over 10 minutes, marks the fewest counters for a 10-minute wait, and
  lists the counters needed for every hour of that day. `src/lib/queueing.ts`.
- **Who may not come today (manager, Insights).** A small, explainable model learned from the branch's last 8 weeks
  (`src/lib/noshow.ts`): for each fact (hour, weekday, days booked ahead, priority, booked for family, the person's own
  past visits) it measures the no-show rate, smoothed toward the branch's overall rate, and adds the effects on the
  log-odds scale (like naive Bayes). It is checked on the newest 25% of visits (AUC: how often a real no-show is ranked
  above a real visit; 50% = guessing). Today's bookings get Low / Medium / High with the main reasons, and
  **Remind high-risk** sends a "please come, or cancel so someone else can use the slot" message (email + SMS, once per
  booking, audit-logged). API: `get_noshow_data`, `remind_bookings`. The sample history now has a realistic pattern
  (more misses late in the day and for bookings made days ahead).
- **Loan check (customers).** Home page tile "Check a loan", and a button on the documents page of loan services.
  Personal, home and education loans: income, current EMIs, years and rate give the largest loan whose EMI keeps all
  EMIs under the usual share of take-home pay (FOIR), capped by RBI's loan-to-value limits for homes (90% up to ₹30 lakh,
  80% up to ₹75 lakh, 75% above) and by the course cost for education. It is an estimate, not an offer; nothing is saved
  or sent. `src/lib/loan.ts`, `src/pages/LoanCheck.tsx`.
- SQL: `supabase/014_stage21.sql`. Tests: `tests/stage21.test.ts` (both backends), `tests/e2e13.mjs`.

## Stage 22: email through n8n (instead of Brevo)

Codes and notices can now be sent by an **n8n** workflow from your own Gmail, with no Brevo account.

- The database posts each email (`to`, `subject`, `html`, `text`) to an n8n webhook with the header `X-QTech-Secret`.
- The workflow **"Q-Tech - Send Email"** (`n8n/qtech-send-email.workflow.js`, n8n Workflow SDK code) runs only when the
  secret matches, then sends the email with the **Gmail** node (sender name "Q-Tech", no n8n footer).
- Set up once in the Supabase SQL Editor (the secret must match the one in the workflow):
  `select qt.setup_mail_n8n('https://<you>.app.n8n.cloud/webhook/qtech-send-email', '<secret>', 'you@gmail.com');`
  then `select qt.mail_test('you@gmail.com');`. The third value receives the codes for the made-up demo accounts.
- Running `qt.setup_mail(...)` again switches back to Brevo. SMS still uses Brevo.
- SQL: `supabase/015_n8n_mail.sql`.
