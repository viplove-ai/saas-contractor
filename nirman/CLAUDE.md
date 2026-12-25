# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Nirman is a construction site management system for a CPWD contractor: labour attendance, a
real stock ledger, expenses with approvals, daily progress reports and dashboards. Modular
monolith — Spring Boot 3.3 / Java 21 backend, React 18 + Vite PWA frontend, PostgreSQL 16,
MinIO for files.

`README.md` is the authoritative setup guide (toolchain install, dev logins, the seed data).
`docs/00`–`docs/09` carry the design decisions; `docs/00-assumptions.md` and
`docs/09-design-decisions.md` explain *why* the rules below exist and are worth reading
before arguing with one.

## Repository layout note

The git root is one level **above** this directory. CI and deploy workflows live at
`../.github/workflows/` and reference paths as `nirman/backend` and `nirman/frontend`. A
change to build steps has to be made there, not in a `.github/` under this folder.

## Commands

Everything below runs from this directory unless noted.

```bash
./scripts/dev-doctor.sh
```

Reports every prerequisite as OK or MISS and changes nothing. Run it first on an unfamiliar
machine.

```bash
./scripts/dev.sh start
```

Runs the whole stack (`db`, `backend`, `frontend`, or `all`). Also `stop`, `status`,
`restart <target>`, `logs <target>`, `reset-db`. It finds processes by listening port rather
than a stored pid, because `mvn spring-boot:run` forks a separate JVM.

Java changes need `./scripts/dev.sh restart backend` — there is no hot reload. React changes
hot-reload on their own.

### Backend

```bash
cd backend && ./mvnw test
```

```bash
cd backend && ./mvnw test -Dtest=AttendanceWorkflowIntegrationTest
```

```bash
cd backend && ./mvnw test -Dtest=AttendanceWorkflowIntegrationTest#typedHoursSurviveVerification
```

```bash
cd backend && ./mvnw -B verify
```

### Frontend

```bash
cd frontend && npm run lint && npm run typecheck && npm run test
```

```bash
cd frontend && npx vitest run src/features/attendance/previewHours.test.ts
```

```bash
cd frontend && npm run e2e
```

`npm run lint` runs with `--max-warnings 0`; CI fails on a warning. `npm run e2e` builds the
app first and runs Playwright against the production output, because the PWA manifest and
service worker only exist after `vite build`.

### Environment constraints

The primary dev machine is macOS 12, which shapes two things you will otherwise misdiagnose:

- **No Docker daemon.** `AbstractIntegrationTest` falls back to the local `postgresql@16` in
  a separate `nirman_test` database (schema dropped and recreated first) when Testcontainers
  finds no daemon. Run `./scripts/dev-db.sh` before the suite in that case. The dev database
  is never touched by tests.
- **Playwright needs its browser fetched once.** This note used to say the suite could not
  run locally at all, which was true of a macOS 12 machine and is no longer true of this
  one — `npx playwright install chromium` then `npm run e2e` runs the whole suite here in
  about half a minute. Do that rather than pushing a change to `frontend/src/offline/` to
  find out from CI whether it works.

## Architecture

### Module boundaries are real, not decorative

`backend/src/main/java/in/nirman/modules/<module>/` with `api/ domain/ repository/ service/
mapper/`. Not every module carries all five (`audit` writes by plain JDBC because
`audit_logs` is append-only and must never be loaded through the ORM).

The rules, enforced by review rather than by tooling:

- A controller in module A never imports a repository or entity from module B.
- Cross-module reads go through the other module's **`*Lookup` service interface** —
  `LabourLookup`, `InventoryLookup`, `ExpenseLookup`, `SiteLookup`, `BoqLookup`,
  `MaterialLookup`, `UnitLookup`, `StaffPayrollLookup`. Each is paired with a `*LookupService`
  impl and returns
  purpose-shaped
  records for the caller (the DPR, the dashboards), not entities. When the DPR needs one
  site's labour for one day, it calls `LabourLookup.day(...)`, not
  `AttendanceRecordRepository`.
- JPA entities never appear in a controller signature.
- Something shared by three or more modules moves to `common/`, and nothing else does.

`SiteAccessGuard` (in `security/`) and `PeriodLockGuard` (in `common/`) query by JDBC rather
than through the owning module's repositories — nearly every module calls them, so routing
through repositories would create the dependency cycles the boundaries exist to prevent.

### Authorization has layers, and they live in the service

`@PreAuthorize("hasAuthority('attendance:verify')")` goes on the **service** method, not the
controller. Permissions are seeded rows (`V2__permissions_and_system_roles.sql`), not
constants scattered through code — a new permission is a migration.

Site scoping is separate from permissions and enforced in the service layer on every read and
write via `SiteAccessGuard.assertCanAccess(siteId)`. The JWT's `sites` claim can only ever say
*no*; a *yes* is re-checked against `user_site_assignments` on the way through, so access
revoked at 10:00 does not survive in a token issued at 09:58. Frontend role checks
(`shared/roles.ts`) hide what a user cannot use — that is UX, never security.

`PeriodLockGuard.assertOpen(siteId, date, module)` blocks writes into a closed accounting
period and is called by every write path in labour, inventory and expense.

A `*Lookup` method carries no `@PreAuthorize` and no guard call: the caller already passed
the check that got it there. Preserve that comment when you add one.

### Ids are client-generated

`BaseEntity` assigns `UUID.randomUUID()` in its constructor rather than letting the database
do it, so a phone offline can generate the id and re-send the same draft three times without
creating three rows. This is the foundation of the offline queue — do not replace it with a
generated identity. `@Version` gives optimistic locking; a stale version on update is a 409.

### Invariants that shape the data model

These are business rules the schema and services enforce together. Breaking one is a bug even
if the tests pass:

- **Stock is a ledger.** `stock_transactions` is append-only; nobody types a balance. The
  balance table is a cache the ledger overrules.
- **Purchase is not consumption.** Cost incurred counts consumption. Material appears as
  three separate figures — purchased, consumed, in inventory — that add up.
- **History does not move.** Attendance freezes the wage rate at verification, so a later
  revision cannot change last month's labour cost. A DPR freezes its figures when sent.
  Approved financial records are voided with a reason, never deleted.
- **An expense is typed at a site; that is not the same as being the site's cost.** The lorry
  of sand is, the accountant's salary is not, and both are typed by somebody standing at a
  site — so booking every expense against its site overstates the job, the same double-count
  docs/09 chased out of material and wages arriving through a different door. `cost_allocation`
  (V36) carries the answer: SITE, COMPANY, or SPLIT, and the split stores **one** number
  (`site_share`), the company's being the remainder, because two stored halves disagree the
  day a total is corrected. **The decision belongs to the approver**, in the same call — deciding
  to spend the company's money and deciding that it was the company's are one question, which is
  why the approval carries it and no permission was minted for it. The head *proposes*
  (`expense_categories.default_allocation`, COMPANY for office and staff heads), so the question
  costs nothing on the two hundred obvious rows and is still in front of him on the diesel bill.
  Re-deciding it afterwards is a different act by a different person — the accountant reading the
  month holds no approval permission at all — and is the one new permission, `expense:allocate`,
  refused once the site is CLOSED. Two things it may not do: a split of the whole amount or of
  none of it (that is SITE and COMPANY, and two spellings of one fact make a register disagree
  with itself), and anything but SITE on a material-purchase or wage head, whose value is already
  carried by that site's store and that site's muster.
- **A deposit is not a cost.** Part of a bill can be money *placed* rather than money spent —
  the security on an electricity meter, the money down on a hired mixer, a cylinder deposit —
  and it comes back when the meter is surrendered. The vendor is still paid the whole bill and
  `payments` still reconciles against `total_amount`; what `expenses.refundable_amount` (V48)
  changes is what the *job* is told the bill cost. Booking it as cost overstates the site in
  exactly the way counting a material purchase twice does, and worse, because nothing ever
  reported it back: the refund arrives months later, usually after the site is closed, and
  landed nowhere. So it is out of `costIncurred` from the day the bill is booked, and
  `ExpenseLookup` carries it as a **fifth** figure that the other four still add up with —
  `Expense.spentAmount()` is the total less the deposit and `companySpend()` is the company's
  share *of what was spent*, because taking the deposit out of both would take it out of the
  day twice. A `SPLIT` is refused a deposit outright: a deposit comes back in one piece from
  one payer, and a split would be two answers to whose refund it is. Settling it is
  `expense_refunds`, a register and not a flag, because a deposit comes back in parts often
  enough (the board adjusts half against a final bill and refunds the rest) that one
  date-and-amount would be a lie about a normal case. **A write-off books no cost here**: the
  loss belongs to the day somebody decided it rather than to the day the connection was taken,
  so it closes the row with a reason and the loss is a fresh expense under a loss head at that
  date — the same shape as a correction after an RA bill is passed. **No new permission**:
  saying part of a bill is a deposit is part of typing the bill (`expense:create`), and
  recording that the money came back is the mirror of recording that money went out
  (`payment:record`), the same accountant reading the same bank statement.
- **An approved expense is re-opened, not edited and not always voided.** Voiding and re-booking
  is right when the expense should not have existed and wrong when a figure was typed badly: the
  replacement carries a new number, the vendor's bill and the system stop agreeing about what the
  record is called, and the supervisor who typed 45,000 for 4,500 learns to telephone the office
  instead of using the screen. `POST /expenses/{id}/revise` keeps the number, cancels the
  approval, and sends it back through the same chain — so what stands is what somebody signed
  again, and `revision` says how many times. It is refused once **cash has gone out** (paid and
  payable are computed against the total, and moving it under a payment already made is how a
  supplier's ledger stops matching his bills), to anybody but the author or an administrator, and
  into a closed period or site. The allocation resets to the head's proposal, because an
  allocation is a decision about an amount and the amount is what is being changed.
- **Material is entered where a delivery is a document, and it reaches the report anyway.** The
  report's day step used to carry two short lists for receiving and issuing, on the argument that
  the man writing the day up should not be sent to four other screens. That argument is right
  about the muster and the bill book and wrong about these two: a delivery has a challan behind
  it, a supplier, an invoice number, a rate the office puts on days later and the two photographs
  V52 demands while the lorry is still at the gate, and a card built for a quick line got
  deliveries typed from memory in the evening with no paper behind them. So `/inventory/receive`
  and `/inventory/issue` own it — and the report's **first step, Material received**, lists the
  day's receipts by site and date and opens that **same full form** (`ReceiveMaterialPage` with
  `embed`, site and date pinned), never a quick line. **The report loses nothing**,
  because the printed material table is read from the store's ledger at the moment the PDF is
  asked for rather than out of the frozen snapshot — a lorry booked in at half past nine at night
  against a report verified at six prints on the copy downloaded next morning, and the line above
  the table names the moment it was taken. That is the one section of the sheet that is not the
  document's own frozen figures, and it says so on the page: the store's ledger is the authority
  on what moved and the report never was. What stays frozen is the **cost** roll-up, which is
  what the report claimed when it was signed; where the two differ the difference is a late
  delivery, which is information rather than a fault.
- **A movement of stock is photographed, and a delivery twice.** A delivery is the one document
  where the thing and the paper are both in front of one man for five minutes and never again —
  the lorry tips its load and leaves, the challan goes into a pocket — and the moving average, the
  month's consumption, a supplier's account and an argument nine months later about whether forty
  bags or thirty-two came off that vehicle all rest on what he typed in those five minutes. So
  `MaterialEvidencePolicy` refuses a receipt without a picture of **the load** and one of **the
  paper**, and refuses one photograph standing for both: they are two different claims, and when
  they disagree the disagreement is the whole point. An issue takes **one** — there is no third
  party and no paper, and the picture is what stops "6 bags of cement" being a figure somebody
  rounded on the way to the office. The load must be an image (nothing but a camera can say what
  arrived); the invoice may be a PDF, because that is how half of them arrive. Refused at
  creation and nowhere else, because that is the only moment it can be satisfied. The rule lives
  in a policy rather than a check constraint for the reason V40 moved the expense's rule out of
  the database: what has to be true spans two tables. **No new permission** — photographing the
  delivery is part of booking it.
- **Rolled-up figures are derived, not stored.** Dashboard tiles and DPR prefill are computed
  per call through each module's read API. A cached total is a second version of the truth.
- **Claiming work is its own act.** A quantity reaches the measurement book only when an
  engineer verifies the report, and only once.
- **The daily report has two authors, and the split is enforced.** The supervisor records what
  the day *was* — whether the site worked, in what conditions, what plant stood on the site, and
  through the entry cards the muster and the bills still missing — and hands it over; the
  engineer records what was *built* and signs. **The line runs where claiming does**: a quantity
  is a claim against the contract and a mixer's running hours are not, which is why plant is the
  supervisor's. It sits on the Work done step as **one list for the day**, below the items and
  never tied to one: being beside the work on screen does not make its hours a claim.
  `dpr:draft` and `dpr:verify` already named those two people, so the line
  needed no new permission, only enforcement in `DprService.update`: a caller without
  `dpr:verify` may not write work items or the narrative, and a `SUBMITTED` report is writable by
  both of them at once — the engineer for the work, because a handover he could not finish would
  leave every report half-written, and any `dpr:draft` holder posted to the site for the day's
  account. The two halves are applied separately rather than checked together — that is what
  stops a supervisor's save, sending an empty work list because his screen has no work step, from
  deleting lines the engineer put on a report he sent back. The "a report that says nothing"
  check sits on `decide` rather than `submit`: nobody has written the work half at handover time.
- **Work is recorded by item, and the supervisor's quantity is a report, never a claim.**
  `work_logs` (V66, docs/11) ties one contract item at one site on one day to how much was done
  and who did it. It is entered on the daily report's **Work done step** (the fourth of five,
  `worklog/WorkDoneStep`), for the supervisor and the engineer alike — there is no separate
  screen, and each item saves to the log the moment it is closed with **Done**, so the step can be filled in
  through the day on a draft nobody has saved. It relaxes the two-author rule above in exactly
  one place: a `dpr:draft` holder writes a **`reported_quantity`** on a log — never the
  report's work line. The engineer reads the same list with a **Measured** box against each
  item, starting at the reported figure; what is in that box is the report's work line and is
  what his signature claims, so the signature is still the only act that claims. His separate
  free-text work step is gone; lines on older reports with no log are listed under the logged
  items. **A log is not attendance**: the
  men offered are the day's live marks (`LabourLookup.paidMarks`), and `work_log_labour` only
  divides a man's day between items — his shares across the day's logs may not exceed his mark
  (PRESENT 1, HALF_DAY ½), checked in `WorkLogService` because the rule spans three tables. A
  man on the roll and on no item is shown on Today and never refused (a watchman works on no
  item). An outsourced site records men per trade (`work_log_trade_counts`) instead. One log
  per site, day and item (`uq_work_log_item_day`); logs close once the day's report is
  `VERIFIED` (`DprLookup.signedOn`). Material is issued through the ordinary issue screen with
  the item preset (`/inventory/issue?item=`), so stock still moves only through the ledger.
  Nothing here stores money: labour cost per item is derived on read. **No new permission** —
  writing what the day was is `dpr:draft`.
- **A report is handed over with a photograph on it, or not at all.** Every other figure on the
  supervisor's half could in principle be reconstructed from another register — the muster has
  the men, the store has the lorry, the bill book has the cartage. A picture of the work face
  cannot be produced from a desk, which is the whole of why it is worth demanding: it is the
  one part of the document that is evidence rather than assertion, and it says somebody was
  standing there. So `DprService.submit` refuses a report with no `dpr_photos` row, and it
  refuses it **on a day the site did not work as much as on one it did** — a flooded site
  photographed on the ninth of July is what an extension of time is granted on, and "no work,
  rain" with nothing behind it is a sentence the department can refuse. It bites at the
  handover and nowhere else: a draft still saves without one, because what is refused is
  handing over an account of a day with nothing behind it and not writing one down, and reports
  handed over before the rule existed are untouched by it. The wizard holds the button and says
  why beside it, on the **Photographs step**, which is the last of the five and where the
  button lives.
- **The daily report is five steps, and moving between them is the save.** Material received,
  Expenses, Did the site work? (the operational question and the muster, embedded
  through `MarkAttendancePage`'s `MusterHandle`), Work done (items, external labour, plant), and
  Photographs (the day in figures, the photographs, the engineer's two observations, and the one
  button — **Hand over**, or **Sign** on a report handed to the engineer). The same five for both
  authors; a day the site did not work drops Work done. **There is no Save button anywhere**:
  Next, Back and a tap on the step bar all go through `goTo`, which saves the step being left
  (the muster, the report's own half, waiting photographs, plant rates). A save that gets **no
  answer** moves on with a note — the site has no signal half the evening and what was typed is
  still on screen; a save the server **refuses** holds him on the step with its reason. The new
  report's id is fixed when the day opens, and a save in flight blocks the next, so fast taps
  make one report. A photograph goes up the moment it is picked; one picked while another is
  going up joins the same run, and Hand over waits for it. **A move that changed nothing sends
  nothing** — on a report two people are writing, an empty save moves the version under the
  other's screen. Without a move the screen still saves when the phone puts the app away, when
  he leaves for another screen and when the day or site is changed (the old day, never the
  new one), and asks before the tab is closed. A stale-version refusal offers **Keep my
  changes**, which re-reads the version and keeps the form; each author writes only his own
  half, so that cannot overwrite the other's. The report's own fields are **not** in the
  offline queue (the muster, bills and deliveries are); with no signal they stay on screen
  until a save gets through. Spec:
  `docs/superpowers/specs/2026-12-13-daily-report-five-steps-design.md`.
- **The daily report asks less (V67).** Material received opens on a question — *No material
  received today* or *Yes, material received* (`no_material_received`, null for unanswered) — and
  the store outranks the answer: any delivery booked for the day, verified or not, clears it
  (`InventoryLookup.deliveryBooked`). **Weather, temperature and hours lost are no longer asked
  for**; the columns stay, the PDF prints them only on a report that carries them, and the wizard
  sends back what a report already had, since leaving them out clears them. **Work is a contract
  item or ad hoc work**: an ad hoc `work_logs` row has `adhoc_description` (and its own unit) in
  place of `boq_item_id`, reaches the report as a line with no item, and so can never claim.
  **A bill is one Amount** with no GST box; a bill already booked with its GST apart keeps both
  figures while it is corrected. The site can no longer name an expense head: *Other…* is gone
  and V67 retired (`is_active = false`, never deleted) the ones already named, which stay in the
  payments register's filter because bills are filed under them.
- **On screen a trade is a "type of worker"** ("Worker type" in a table heading). Code, error codes
  and columns still say trade / skill category; do not put "trade" back in front of a user.
- **A project's gallery is its reports, read the other way round.** The report is where a site
  is photographed — it is refused at handover without one — so every picture of the work was
  already on file, one report at a time, findable only by knowing the day. `GET /dprs/photos`
  (`DprGalleryService`) reads them by project instead, newest day first, each naming its
  report and its site, and the project page links to it. **Nothing is stored for it and no
  file is copied**: a gallery with rows of its own is a second list of the same files, and it
  stops matching the first the day a report is deleted. A draft's photograph is shown with its
  status beside it — the picture is of the site whether or not the day has been handed over.
  **No new permission**: whoever may open the day may see what it was a report of. The query
  takes typed flags beside always-bound values rather than `(:x IS NULL OR …)` — see the JPQL
  note under Database changes.
- **The day's account stays with the site until the report is signed; the figures freeze at the
  handover.** Two different promises, and only the second one is about the snapshot. Whoever
  holds `dpr:draft` at that site may still correct the weather, the operational status and the
  plant on a `SUBMITTED` report — the same supervisor or the one who relieved him, because a
  site is a shift roster and the second mixer that arrived at four is a thing he can see and the
  office cannot. It used to freeze at the handover, and the correction went by telephone. The
  **engineer** may not write that half at any point (`assertSupervisorHalfUntouched`): he signs
  somebody else's account of a day he may not have been standing on. `Workflow.acceptsTheDaysAccount()`
  is the one place the rule lives. The rolled-up figures still freeze at submission, and
  `refreshSnapshot` runs only before the handover — a muster corrected afterwards shows up as a
  difference between the document and today's records, which is information, not a fault.
- **The engineer's signature claims the work; the office's approval ends the document.** `VERIFIED`
  is no longer terminal: `dpr:approve` (V37, the office's alone) countersigns it and the report
  becomes `APPROVED`. The approval **claims nothing** — the measured quantities reached the
  measurement book at verification and stay exactly where they were, because the man who measured
  the work is the man who can answer for it, and holding the claim back until an office acted
  would put the contract's progress with somebody who was not there. What it buys is the recorded
  moment of acceptance the office never had: before it, a fortnight of signed figures was first
  met in a monthly return. It is refused on anything but a `VERIFIED` report and refused twice.
- **A signed report is not closed to the office, and sending it back withdraws what it claimed.**
  Until V65 the engineer's signature was the last moment anybody could send a report back, and a
  report the office read a week later and found wrong — the wrong day's weather, a quantity the
  tape did not agree with — could only be argued about. `POST /dprs/{id}/send-back` is the
  office's, on a `VERIFIED` or an `APPROVED` report, with a reason: it goes to `REJECTED` like a
  report the engineer returned, both authors correct it, the supervisor hands it over again and
  it is signed again, and `revision` counts how many times, as `expenses.revision` does. **The
  claims come out with the signature.** The signature is what posted the measured quantities, so
  `BoqProgress.withdrawFromDpr` posts a **negative row per claim** — same line, same day, same
  report, pointing at the row it undoes through `reverses_entry_id` — never a deletion, so the
  line's history reads claimed, withdrawn, claimed again. Without that the corrected report would
  either double-claim on its second signature or, worse, be skipped by `uq_boq_entry_dpr_item` as
  already posted and never claim the corrected figure; the index is therefore over
  `(dpr_id, boq_item_id, dpr_revision)` and each signature claims under its own revision. **Both
  signatures come off**: a report printed while it is back with the site must not draw the
  engineer's name under figures he is about to be asked to change, and `ck_dpr_decided_by` is
  restated so a `REJECTED` report names its returner (`returned_by`) rather than a verifier it
  no longer has. **No new permission** — this is `dpr:approve`: deciding that a signed document
  is accepted and deciding instead that it needs correcting are one question answered by one
  person, and the engineer is deliberately not given it, because he sends back what is still on
  his desk and a report he has signed is no longer his to open.
- **The observations step asks two questions, and used to ask seven.** What survives is
  instructions received from the department and the plan for tomorrow — the two things the
  office cannot learn from any other record. The summary of work restated the work rows above
  it; delays, safety, quality and the note to management were prose the site was asked for every
  evening and answered with "nil", and a form that asks more than it needs teaches the man
  filling it that nothing on it is worth reading. **The columns stay.** Reports were signed with
  those fields in them, and the PDF and the register panel print each one only when a report
  carries it — so the old reports read as they always did and the new ones are not a page of
  dashes.
- **A day the site did not work is a different report, not an empty one.** It carries a cause off
  a closed list (`NonOperationalCause`) and no work items at all, and it is handed over and
  signed like any other. Free text would not do: "nine days to rain in July" is a claim against
  the department and "some days, see the notes" is not, so the cause is the countable half and
  the note beside it is the half a person reads. Records behind such a day — a watchman on the
  muster, a lorry at a shut gate — are **shown and not refused**; the man on the site is the one
  who knows. Only the work item is refused, because it is the row that reaches the measurement
  book. And the refusal runs both ways: a day already carrying measured work cannot be turned
  into a day nobody worked, because if a quantity was measured the site worked.
- **The muster reaches back for a man taken on late, and stops at an approved report.** A
  posting begins the day somebody typed it, which is rarely the day the man first stood on the
  site: men are onboarded on a Monday for the week they have already worked, and a transfer is
  recorded when the office hears of it. So the roster for a day offers, below the men posted
  there that morning, everyone whose posting to the site begins *after* it — labelled with the
  day it begins — back to the site's start (else the project's), and never forward of today.
  The one day it may not reach into is one whose daily report the office has `APPROVED`
  (`DprLookup.approvedOn`, the report module's one lookup): the head count on an approved
  report is a figure the department has been given. Short of that the muster and the document
  may differ, which docs/09 already calls information. Two things follow. What the posting
  used to guarantee — one man, one roll, one morning — is now checked directly, against the
  live marks he carries at any other site that day, because the posting no longer says where he
  was. And a day before his first wage rate is priced at that first rate, the one he was taken
  on at, frozen onto the row at verification exactly like any other; a day *after* his last
  rate ended stays unpriced. The admission check runs on a **new** row only: an existing row
  was admitted once, and editing or replaying it is not a second admission. **No new
  permission** — marking a man is `attendance:create` whichever day it is for.
- **A man may stand on two sites, and his day still adds to one.** `uq_alloc_open` allowed a
  worker one open posting, which was the guard against being marked present at two sites on a
  morning — the right rule at the wrong table, because the firm lends men between sites and the
  register offered only a transfer or nothing, so he was marked on one roll and worked on two.
  V64 makes the posting per site (`uq_alloc_open_site`): `POST /workers/{id}/allocations/share`
  opens a second posting with the first left standing, `.../allocations/{allocationId}/end`
  closes one of them on a last day and is refused on his last (a man must stand somewhere; that
  is a transfer or a standing-down), and a transfer still closes every posting he holds. The
  guard moves to `AttendanceService.assertDayNotOverclaimed` as the arithmetic it always was:
  PRESENT is a day, HALF_DAY half, ABSENT and LEAVE nothing, and his live marks across every
  site on a date may not come to more than a day — run on every save and every edit, not only
  when the roll reaches back, because "posted here, so nowhere else" is no longer true of him.
  A half day at each prices at half his rate each, which is what he earned. **No new
  permission** — sharing is `worker:write`, as the transfer is. The fence is site scope, and it
  is one fence wider than the transfer's: a handover is to somebody else's site by nature, but a
  share keeps the man on your roll and adds one you answer for, so a site-scoped caller must hold
  the site he is lending him to as well. A supervisor shares among the sites he supervises; the
  office shares him anywhere. `WorkerResponse.currentSiteId` still names one site — the one he
  has stood on longest, which is what his overtime rate was priced against — beside
  `currentSiteIds`, which names them all.
- **A head count is not attendance.** On a site flagged `uses_outsourced_labour`, the day is
  recorded as counts per trade in `site_labour_counts` — no worker, no wage rate, no ledger
  posting, because the supplier bills for the work. Hours are recorded (per man, nullable,
  and null is not zero) and stay unpriced: nothing multiplies them by a rate. The DPR prints
  them beside the muster roll and never inside its wage cost or its hours —
  `dpr_labour.outsourced` and `daily_progress_reports.outsourced_man_hours` are what keep the
  two apart once the report is frozen. **The men, though, add.** "How many men stood on the
  site" is one question, and the department asks it of the site and not of the payroll — so
  `DprResponse.menOnSite` is `labour_present_count` plus `outsourced_head_count`, derived per
  call like every other roll-up and stored nowhere, and it is the head count the register, the
  panel, the wizard and the PDF lead with. What refuses to add is anything with a rate behind
  it: a man-hour on the muster has one and a man-hour at the gate has none, so the hours stay
  in their own columns and the total prints with its two halves beside it rather than in place
  of them. Do not reuse the name — `DayCountsResponse.totalHeadCount` is the suppliers' men
  alone. The screen calls this **external labour** and asks which supplier sent the men, off
  the one supplier register (V23); naming him stays optional, because a count with no name on
  it is still a true count.
- **A float is a running account with one holder, and it is allowed to go negative.** Petty cash
  handed to a supervisor is `site_advances`, which has existed since V1 with no screen onto it,
  cleared one way: the holder submits a settlement listing his bills and the office approves it.
  That shape is right for a fortnight of pocket receipts and wrong for the ordinary case — one
  bill he already paid at the counter while the lorry stood at the gate — which sat in the
  payable queue looking like money owed to a shopkeeper settled an hour after delivery. So
  `POST /expenses/{id}/charge-to-float` settles it the other way, and **it is recorded as a
  payment**: the supplier *was* paid, `paid_amount` moves, and approved cost, cash paid and
  payable still reconcile. Only the source of the cash differs, which is the whole of what
  `payments.site_advance_id` (V49) says. It carries **no new permission** — `payment:record` is
  the accountant's, and choosing between the two ways of settling a bill is part of settling it,
  the same argument that minted none for the allocation on the approval. It **names the man, not
  the float**: the office knows who paid and has no reason to care which envelope the rupees came
  out of, so the server charges his oldest float with something left in it and falls through to
  his most recent when they are all spent. That last case **overdraws the float**, and V49 removed
  the check that made it unrecordable: a man holding ₹5,000 who buys ₹7,000 of steel is owed
  ₹2,000, refusing the row never stopped it happening, and `OVERSPENT` is its own status because a
  float read as SETTLED drops off the open-balances report — leaving the one position the office
  most needs in front of it as the one it stopped looking at. The batch settlement keeps its own
  ceiling: a holder's *claim* about his own pocket is checked, an approver's decision about a bill
  he has just approved is not. A bill that has been paid either way is refused on a settlement,
  because the same rupees would otherwise leave the same pocket twice.
- **A balance is summed, never stored.** `FloatBalanceRow` is rolled up per call from the floats
  themselves — issued, spent, returned, and the signed difference — for the reason the vendor
  account keeps no balance on the vendor: a figure somebody can write is the version that stops
  matching the rows behind it, and the rows are what the argument is about. The register shows
  what is **out with the staff** and what is **owed back to them** as two figures and never nets
  them: cash to account for and cash to hand over are two different acts, and one net number is
  neither. Reading the register is `expense:read`; reading *your own* pocket is behind nothing at
  all (`GET /advances/my-float`), because a man is entitled to know what he was handed without
  being entitled to know what the engineer beside him was handed — and the expense form that
  shows it is opened by exactly him. `SiteStaffing.postedTo` answers who a float may be handed to,
  because the user list is behind `user:read` and an accountant holding `advance:issue` could
  otherwise reach the call that hands over the money and not the one that says who is there to
  take it.
- **An advance is deducted at approval and recovered on the payday, and those are two different
  facts.** `worker_advances` has been in the schema since V1: approving a recoverable advance
  posts `ADVANCE` to the man's ledger and the settlement sheet nets it out of his wages from
  that day. What nothing recorded was the payday — the ledger had a `PAYMENT` entry type with
  no writer — so `recovered_amount` and the row's status sat at zero for ever and net payable
  only ever grew. `worker_payments` (V62) is the payday: `POST /worker-payments` posts
  `PAYMENT` and, in the same transaction, marks every open recoverable advance the man's wages
  have covered as recovered, oldest first, with `advances_recovered` on the payment row saying
  what that payday closed. **He cannot be paid past `netPayable`**: the figure beyond it is
  money against wages not yet earned, which is an advance, and refusing it keeps two registers
  from telling one story in two places. Recovery is a payday's act and never the approval's or
  the verification's — until there is a payday the advance stays open whatever the wages have
  covered, which is what `openAdvanceAmount` on the settlement reports. **Nothing here posts an
  expense**: the wage was counted as cost at verification (the double-counting rule in docs/09)
  and the office books the cash under an `is_labour_payment` head as it does today, if at all.
  The payday minted **no permission** — recording that money left the firm to settle what it
  owes is `payment:record`, and a wage is the oldest thing the firm owes. Recording the
  advance minted **one**, `worker:advance` (V63), for every role: it sat behind
  `advance:issue`, which also hands a member of staff a site float, and the supervisor who
  hands a man ration at the gate must not thereby be able to hand himself petty cash. Widening
  the recording is safe because it deducts nothing — the row is DRAFT until somebody holding
  `advance:settle:approve` decides it comes out of his wages, the same split the muster roll
  runs on. The screen is `/workers/advances`, and it draws the advances waiting on a decision
  first.
- **A labour payment settles a wage only where a wage was costed.** `is_labour_payment` keeps
  money handed over for wages out of cost incurred, because verified attendance already
  counted it. On a site flagged `uses_outsourced_labour` there is no muster and nothing was
  costed, so the same head means the opposite: the supplier's bill is the only record of what
  the labour cost, and excluding it reports a site whose men were free. So the flag is read
  against the site — `SiteLookup.outsourcedLabourSites` in `ExpenseLookupService` and
  `ExpenseReportService`, and the register row is named `wageSettlement` for what it decides
  rather than for the flag it starts from. The bill lands in `costIncurred` instead of
  `labourDisbursements`; the four figures still add to total booked, which is what keeps the
  omission checkable. Its sibling, `is_material_purchase`, is untouched — a bag of cement
  becomes inventory whoever laid it.
- **The plant on the report is priced by whoever it went to, never by the site.** `dpr_machinery`
  carried hours and no money until V39, and the supervisor still writes only the hours: he
  watched the mixer run, but the hire agreement is not his and a rate box on his screen is a
  number guessed at seven in the evening — the same line V15 and V24 draw, that the field may
  name a thing and never value it. `PUT /dprs/{id}/plant-rates` is its own call because the
  plant rows are the supervisor's half and the rate on them is not, and it carries **no new
  permission**: `dpr:verify` and `dpr:approve` already name the two people a handed-over report
  goes to. Refused on a draft (nobody has been given it, and the list is still moving) and on an
  APPROVED report (a figure that can still move is not a signed one). The amount is derived per
  call from the rate and the row's own hours, so a corrected seventh hour carries into it; an
  hourly rate charges the hours **run** and not the hours stood, because standby is agreed
  separately and charging it at the running rate would invent the figure docs/09 refused to
  invent. And the rate survives the supervisor's later correction of the plant list —
  `replaceMachinery` rebuilds the table and carries rates across by the machine's name, because
  otherwise the second mixer arriving at four deletes the office's figure. A machine renamed
  loses its rate, which is right: what was priced was "JCB 3DX".
- **The papers stay with the person, and are really deleted.** Every figure on a staff record
  was typed off a document — the Aadhaar card the last four digits were read from, the cheque
  the account number was copied from, the letter somebody signed — and until V51 those stayed in
  a folder at head office, so the record could state an account number and never show the
  passbook behind it. `staff_documents` is keyed on **`user_id`, not on `staff_profiles.id`**: a
  member exists as a login on the day he starts and `StaffRecordService.get` deliberately answers
  a member with no profile with blanks rather than a 404, so papers that could only hang off a
  saved profile would wait in the drawer until somebody had typed the rest of the record. What a
  paper is comes off a **closed list with a free note beside it** — the same split V34 drew for a
  lost day, because "who has no PAN copy on file" is a question an office asks and a caption
  spelled four ways answers four times. **No new permission**: holding somebody's bank account
  number and holding the picture of the passbook it was read off are one act of custody, so
  `staff:read` and `staff:write` are already exactly these two questions. And the row is
  **deleted, not voided** — the rule that keeps an approved bill on the books does not reach
  here, because a document is not a figure anything was computed from and the ordinary reason to
  remove one is that it is the wrong man's card. The file goes with it
  (`AttachmentLookup.discardFor`, the mirror of `claimFor`), because keeping a scan of somebody's
  identity document so the register does not lose a row is the worse of the two failures.
  **Nothing about the member is written**: a scan of an Aadhaar card does not fill in the last
  four digits, since reading a number off a photograph is the office's act and a screen that did
  it silently would put a figure on the payroll nobody had looked at.
- **A member's signature is his own, and the documents draw it.** Three documents print a
  name over a line — the offer letter over the administrator's, the daily report over the
  supervisor's ("Prepared by") and the engineer's ("Verified by") — and every one went out with
  the line blank. `users.signature_attachment_id` (V60) holds one picture per member, uploaded
  through `PUT /auth/me/signature` and **by nobody else**: the path carries no user id, because
  an administrator who could upload a signature for a supervisor could put that supervisor's
  name on a report he never saw, which is what a signature exists to rule out. So it carries
  **no permission** — being signed in is the whole authorisation. It hangs off the login and not
  the staff record for V51's reason (a member exists as a login on the day he starts). The
  picture is cropped **on the device** to one fixed 3:1 shape (`shared/signatureImage.ts`) so
  every signature prints in the same 42 × 14 mm box, and the server stores no size. The offer
  letter no longer asks who signs or whom the candidate reports to: the signatory is the
  administrator issuing it, an accountant holding `staff:write` is refused, and issue is refused
  until he has a signature on file (a preview may print the line blank). The report draws each
  signature **only once the act has happened** — a submitted report carries the preparer's, a
  verified one the verifier's — and draws what each holds on the day it is printed, since the
  report has no filed copy; the issued letter is a filed PDF and keeps the hand it went out with.
  `MeResponse.outstanding` names what a member still has to supply (today `SIGNATURE`, for every
  role) and `SignaturePrompt` on the shell asks for it once per sitting, dismissable, keyed to
  the member because a handset changes hands. Reading a signature into a PDF is
  `AttachmentLookup.dataUri`, the one read of an object's bytes that crosses the module boundary,
  and `SignatureLookup` is how the report module asks for it without touching the user.
- **Plant is held, not consumed.** A mixer is at the site in March and in June, so
  `site_equipment` is its own register and no equipment row ever reaches
  `stock_transactions` — a posting would report the mixer as used up by the slab it poured
  and leave the store's balance claiming there is nothing to pour with. Anybody posted to the
  site may enter a machine (`equipment:create`) and only an administrator accepts it
  (`equipment:approve`) or removes it (`equipment:write`); an administrator's own entry
  arrives accepted, because a queue of his own rows is one he learns to click through.
  **Correcting is shared, and re-opens.** Anybody holding `equipment:create` corrects any row
  standing at a site he is posted to — its description or its photograph — because an entry he
  may create and never amend leaves him reporting a broken mixer by telephone. It was his own
  entries only until the shift roster made a nonsense of that: the man who wrote the mixer down
  in March is on another site in June, and the one who can see the broken jaw was the one
  refused the row. His correction is not quiet: `SiteEquipment.reopen()` puts the row back to
  PENDING and clears the decision with it, so nothing reaches the register unread — which is
  what makes widening it safe. The office's own correction does not re-open, for the same
  reason its own entry arrives accepted.
  **A machine is photographed as many times as it takes.** `site_equipment` held one
  `photo_attachment_id`, and one is the wrong number: a mixer is identified by its plate, its
  condition is argued about from the state of its drum, and the crack in a breaker's jaw is not
  in the same frame as the asset code on its side — while the office is being asked to agree to
  all three at once. What one column actually produced was a supervisor photographing the plate,
  then the damage, and the second silently replacing the first with nothing on the screen to say
  anything had been lost. `site_equipment_photos` (V55) is the same shape V52, V45 and V40
  already have: the link only, the file in `attachments`, and no `doc_type` — a delivery needs
  one because the load and the paper are two claims that can *disagree*, and pictures of a
  machine are all the same claim. Each file is claimed to **its own photo row** rather than to
  the machine, so removing one picture discards exactly one file. The re-opening rule keeps its
  shape with one asymmetry: adding to a row that already carries pictures re-opens it, adding
  the first ones does not (nothing the office read has changed), and **removing always does** —
  taking evidence away from an entry the office accepted always changes what it agreed to.
  **No new permission**; photographing a machine is part of entering and correcting one.
- **The field may name a thing, never value it.** A material off a challan
  (`POST /materials/field`) and an expense head off a bill (`POST /expense-categories/field`)
  both create real rows marked `provisional`, both refuse everything that carries a number or
  a consequence — rate, HSN, the two expense cost flags — and both answer a name the
  organisation already holds with the row it already holds, because two rows for one thing
  split one figure into two that never add up. **Naming has a second half: unnaming.**
  `PUT /materials/{id}/field` lets the same permission correct the name it gave — the name and
  nothing else, not even the unit, because changing what a material is measured in re-reads
  every quantity ever booked against it. The correction marks the row `provisional` again, so
  the office reads the new name; an office caller does not re-open it. Without that half,
  "celment" sits on every picker until somebody notices and the man who typed it routes round
  his own mistake by naming a second row — the split balance reached from the inside.
  **A supplier is the third of them** (`POST /vendors/field`, V50), and the one where the line
  is sharpest: `vendor:write` is the accountant's, because he holds the GSTIN, the bank account
  and the credit period and a mistake in any of them is money sent to the wrong place. But the
  supervisor names a supplier on a delivery, on a day's outsourced labour and on a bill he has
  just paid out of his float, and "he is not in the list" was a telephone call to the office. So
  the field may say what the firm is called, what it supplies and how to reach it — and none of
  what values it, not even the active flag: what he onboards arrives **active**, because a
  supplier being named is a supplier being used, and taking one off the register is the office's
  act. The register shows him the phone number and hides the account, which is behind
  `vendor:balance:manage` and always was. The duplicate check bites harder here than on a
  material: two rows for one firm split his *account* in half, and neither half is what he thinks
  he is owed.
- **A salary is not one number, and the payslip is the proof.** `staff_salary_revisions` held
  one `monthly_amount` from a date, which is the right shape at the wrong resolution: the
  provident fund is computed on basic and dearness allowance, the state insurance on the whole
  packet, gratuity on the same wage the fund uses, and the Code on Wages then overrules all
  three by counting the excess as wages wherever the allowances have been let run past half of
  the packet. A single gross answers none of them, so the office answered them in a spreadsheet
  and the system held a figure that agreed with the payslip by luck. V54 puts the five
  components on the revision that already carries the date they apply from — not a second
  effective-dated table beside it, which would be two answers to one question disagreeing the
  first time somebody edited one. Rows written before it are **older, not wrong**: a gross with
  no breakdown is a true record of what somebody was paid, and the only thing it cannot do is
  produce a payslip, which the office is told in a sentence rather than shown as five zeroes.
  The statutory rates live in `StatutoryContributions` and in no column anywhere: they are
  national law, identical for every organisation, and a payslip carrying the wrong provident
  fund rate is the one mistake in this feature that would never be noticed from the document.
  **Two judgment calls are stated there rather than buried** — the fifty-per-cent test is run
  on the fixed structure with overtime left out of it (read at its widest the proviso would
  make a man's fund wage rise and fall with his Sundays, which no payroll office in the country
  does), and the ceilings are prorated for a part month.
- **A payslip is frozen, and it is the exception that proves the rule.** Everything else here
  is derived per call because a stored total is a second version of the truth. A payslip is not
  a roll-up: it is a *document issued to a person*, kept three years by statute, reconciled
  against a transfer that has already left the bank and quite possibly folded in somebody's
  pocket. One that recomputed itself would change the day an administrator corrected a salary
  revision, and the copy in the office would stop matching the copy in his hand. The identity
  fields freeze with the figures, because a woman who marries in August has not changed the
  name on July's payslip. A `payroll_runs` row is **drawn, corrected, finalised once** and never
  reopened; a figure found wrong afterwards is corrected in the next month, the same way an
  over-measured quantity is. **Redrawing keeps what was typed** — the structure half is rebuilt
  and the days, overtime, tax and recoveries are carried across, exactly as the daily report
  carries the office's plant rates over a supervisor's corrected plant list, because a redraw
  that reset them would not be used and the month would go out on a figure everybody knew was
  wrong. Three figures on the row are the **employer's** and sit outside `total_deductions` and
  outside the net: they print on the register and never on his slip. **Two things are typed and
  not computed, and both say why**: the tax, because it depends on a regime he elected and
  declarations he made and this system holds neither — a figure guessed there is money
  deposited to the government in somebody else's name — and the salary advance, because a loan
  against pay is its own ledger and half of one would be worse than none (`site_advances` is
  deliberately not it: that is petty cash cleared by producing bills, and netting a man's wages
  against the float in his pocket confuses two different debts). **Nothing here posts an
  expense**, for the reason billing never writes progress entries: a bill that appeared in the
  approval queue because a payroll run was finalised is a bill nobody typed and nobody can
  answer for.
- **The offer letter states the record and is filed back onto it.** The designation, the
  joining date, the probation, the notice period and the whole structure are already columns
  somebody typed; a screen that collected them again at letter time would be a second place to
  state the same terms, and the letter and the payroll would disagree about the man they both
  describe inside a year. So `OfferLetterService` reads them and refuses to be told them — what
  the request carries is only what belongs to the letter (where he is posted, whom he reports
  to, by when he must answer, who signs). Issuing it renders the PDF **afresh on the server**
  rather than taking the preview's bytes back from the browser (a document the client could
  hand us is one the client could have edited) and files it through V51's register as a paper
  of type `OFFER_LETTER` — distinct from `APPOINTMENT`, because an offer is made and may be
  declined and an appointment letter confirms somebody who has started, and "which offers have
  not come back signed" cannot be answered by a list that calls both the same thing. A letter
  that lived only in a download folder would be the one term of employment nobody could produce
  when it was disputed. **It prints no net figure**: a candidate shown a take-home on the day he
  was offered the job and a smaller one on his first payslip has been told two things by the
  same employer. **No new permission** — `staff:write` is already this act of custody, the
  argument V51 made about the passbook and the account number.
  **The annexure states the deductions it can compute, and no net.** "Subject to statutory
  deductions" is the sentence every candidate reads as meaning nothing and then queries on his
  first payslip, so the provident fund and the state insurance are printed — they are arithmetic
  on the structure and depend on nothing he has yet decided, and they are computed through the
  *same* `StatutoryContributions` the payroll uses, so the letter and the first payslip agree by
  construction rather than by luck. A scheme that does not reach him prints **"Not applicable"**
  rather than going missing: a row quietly absent is one the office never notices it forgot to
  tick. The tax stays out and says why, in a box, because a candidate who works his own net out
  of a table that omits it has been misled by arithmetic he did himself.
  **Accommodation and fuel are facilities, not components** (V56). The Code on Wages excludes
  the value of house accommodation and a sum defraying special expenses from wages, so putting
  either in the packet would inflate the total the fifty-per-cent test runs against and move the
  fund wage of everybody given a bed. They sit on the profile beside the notice period, a flag
  with a sentence next to it, and nothing about them reaches a payslip. A null fuel figure means
  reimbursement at actuals, which is an arrangement and not the same statement as zero.
  **The letter's sentences are built in Java, and its clause numbers are too.** openhtmltopdf
  writes each inline run into the PDF separately and an extractor reads them back in layout
  order, so a sentence assembled from conditional spans comes out of a copy-paste with its
  clauses interleaved — and an `<ol>`'s markers came out as a column of bare numbers at the top
  of the page with the clauses unnumbered below. The terms are a table whose numbers are decided
  in the service (SpEL will not call a mutating counter from the page, and a counter run over the
  whole list would number a permanent member's letter 1, 2, 4, 5), and anything conditional is
  one string by the time the template sees it.
- **A wrong stock figure is reported, never edited.** `stock_transactions` is append-only, and
  an ADJUSTMENT is `inventory:adjust`, the office's, because a role that can move a balance can
  hide a loss. That left the one man who can see the shed unable to say anything about it. So
  `stock_correction_requests` (V35) holds a *request*: `inventory:correct` raises one, it posts
  nothing, and an administrator accepting it calls `StockAdjustmentService.adjust` — the same
  period lock, the same refusal to go negative, the same signed row in the store's history. The
  accepted request keeps `posted_txn_id`, so "what did the office do about my count" has an
  answer, and a refused one keeps its reason, because a request that vanishes when it is turned
  down is a shed nobody counts twice. One open request per store and material: two are how the
  same correction gets posted twice.
- **A measurement is not a daily report, and the split is the whole billing feature.**
  `boq_progress_entries` says what a day *reported* — the supervisor describes it, the engineer
  signs it in the evening, and it drives the dashboards. `measurement_sheets` say what a tape
  later *measured*, and they drive the bill. Forcing the two into one act means either the daily
  record is signed late or the bill inherits a number recalled at seven in the evening, because
  the tape comes out days later — usually the week the AE is due. The two ledgers are allowed to
  differ and the difference is information, not a fault; reconciling them by posting automatic
  adjustments between them is the part that can quietly rewrite a signed figure, and it is
  deliberately **not built**. Nothing in `billing` writes `boq_progress_entries`.
- **The sheet is the unit, and its two totals must agree before it is signed.** A measurement
  sheet is a piece of paper: one contract item, a dozen ruled rows, and a total the engineer
  worked out by hand at the foot. `written_total` is that figure and `computed_total` is what the
  rows come to; signing while they differ is refused in `MeasurementService.sign` and by
  `ck_sheet_signed_agrees` under it. That one number catches a typing slip, a skipped row, a
  transposed 5.8 for 8.5, and his own arithmetic, and it needs no cleverness — only subtraction.
  **The browser computes the same total** so he sees the answer while typing, which makes
  `types.ts`'s `round2` a second implementation of `MeasurementLine.computeContents`: it rounds
  half-up on the decimal a human would have written, because `Math.round(v * 100) / 100` sends
  1.005 *down* and the server sends it up — and a client that disagrees tells him his sheet
  balances and then watches the signature be refused. Six shapes cover every line in a real bill
  (`nos × mult × L × B × H` and its four subsets, plus a length taken against a tested kg/m), and
  **a blank dimension is not a zero**: a linear item has no breadth.
- **A quantity is paid once, and a passed bill is what was paid.** `measurement_sheets.ra_bill_id`
  holds one value, so the second bill cannot see a sheet the first claimed — the double-payment
  guard is the column, not a rule somebody has to keep remembering. `ra_bill_items` is a snapshot
  written at the moment a bill is passed and read for ever after, so measuring more work moves the
  next bill and never this one. Everything the CPWA-26 form needs falls out of those two: "since
  previous" is this bill's own sheets, "up to date" is those plus every earlier bill's, and the
  previous-bill amount comes off the earlier snapshot — which is how a hundred and fifteen
  hand-typed figures per bill stop existing. A correction after a bill is passed is a **fresh
  sheet with negative rows** in the next bill; a bill sent back before it is passed re-opens
  through the same chain and counts the revision, exactly as an expense does.
- **The tender's details are asked once, at its first bill.** `agreements` holds what prints on
  every page of every bill of that tender — contractor, the officer who measured, who prepared
  and checked it, the division — and the rate chain. `RaBillService.create` refuses the first bill
  without them rather than printing a CPWA-26 with blanks on it. **The chain is stored, never the
  rate**: schedule rate × coefficient, + cost index, − tender percentage, each step rounded as the
  printed analysis rounds it. A cost index revised by circular then reprices every derived rate
  instead of needing forty cells found and changed, and the derivation can be *shown* when the AE
  questions it. That the source workbook retyped these into forty-three sheets is why it says
  "3rd RA Bill" on its measurement pages, "4th RA Bill" on its abstract, and carries a sheet named
  `MB1st RA`.
- **A tender is priced under an edition, and stays priced under it.** `reference_documents` is
  the shelf — schedules of rates, cost index circulars, specifications — with the file itself in
  `attachments` beside the row, so a rate questioned in March can be opened at its own page.
  What matters is not holding the latest edition but being able to say **which one a given
  tender was let under**, so `agreement_documents` stores that link rather than resolving
  "whichever is current" at read time: an agreement let in 2025 is a DSR 2023 agreement for as
  long as it runs, and a bill that repriced itself the day DSR 2026 was published would invent
  money in one direction or the other. `supersede` therefore moves a status and touches no
  agreement, and withdrawing an edition a tender still cites is refused — a document that
  vanished from under a live agreement would leave its bills unable to say what priced them.
  Registering an edition **without a file is allowed**: the office knows the notice cites DSR
  2023 the moment it reads it and may not have a copy for weeks. Only a `COST_INDEX` carries a
  single percentage (`ck_refdoc_index_percent`); a schedule has thousands of rates and no one
  number. **No new permission** — `dsr:manage` was minted for exactly this custody, and deciding
  which edition governs a tender *is* deciding its rates.
- **The notice already knew.** `NitPdfParser` has extracted `civil_dsr_year` and
  `civil_cost_index_percent` since the tender module was built, and `nit_documents` has been
  storing them with nothing able to use them — the agreement's rate chain was typed in by hand
  at the first bill, off the same PDF the system had already read. `NitLookup.rateBasis` closes
  that loop: the agreement form is *offered* the year and percentage the notice stated and the
  matching edition on the shelf, and the office confirms. It is a suggestion and never a
  decision, applied once and only into boxes still holding their defaults — typing over
  somebody's correction because a query resolved late is worse than not offering at all.
- **A BILLING_ONLY project still gets a site.** `projects.mode` marks a tender imported from a NIT
  to prepare bills and nothing else — no muster, no store, no daily report. `NitImportService`
  already produced exactly that shape (a project with `boq_items` and no sites), and the flag only
  decides what the screens offer. But `SiteAccessGuard` takes a site id, and a project with no
  sites has nothing to scope on; the alternative to giving it one is a second access model beside
  the first, which is how a system gets a hole in whichever of the two nobody updates. So it is
  given one site and the billing screens never show a picker — the same argument `SiteService`
  already makes about stores. **Assign the importing user to it in the same act**, or he creates a
  project he cannot read and the failure looks like a permissions bug.
- **The paper is generic, and its serial is the duplicate guard.** One master sheet design,
  printed in bulk, used on any tender — the engineer writes the item number and picks the project
  and item in the app when he enters the page. A per-project register would need a print pipeline
  and would go stale the day a deviation item was approved. The pre-printed serial is unique, and
  entering a page twice is refused: two people each assuming the other had not is how a quantity
  gets paid twice. The corner marks and dropout-coloured boxes on `measurement-sheet.html` cost
  nothing now and are what would let a photograph be read automatically later without reprinting
  the books — **nothing reads them yet**, and the photograph on a sheet is evidence, not input.
- **A site is never without a store.** `SiteService.create` gives every new site one, named
  `site-<site code>` after it, because a store is not a decision anybody was making and an
  empty store picker strands a lorry at the gate. The Stores screen is for the second store
  and the third. A store the ledger has touched is refused deletion by `StoreDeletionGuard`
  and goes inactive instead.

### Error contract

`GlobalExceptionHandler` owns every error body (RFC 7807); `server.error.include-message` is
`never` so nothing leaks around it. Throw `BusinessException` — 422 by default, with
`notFound`, `forbidden` and `conflict` factories for the other codes. Business rule
violations (negative stock, locked period, editing an approved record) are 422, not 400.

### Frontend

`features/<module>/` holds `api.ts` (TanStack Query hooks), Zod schemas reused by both the
form and the offline draft, routes, and components used only by that feature.

`shared/apiClient.ts` — a 401 triggers exactly **one** refresh attempt shared by every request
that raced into the failure. The shared promise is load-bearing: rotating the refresh token
twice reads as theft to the server and revokes the whole family.

`shared/siteSelection.ts` — **the selected site is app-wide, not per screen.** Every screen
with a site picker calls `useSelectedSite(sites)` and gets back the `[value, onChange]` pair a
`useState` used to give it; the choice is shared through one store, persisted in
`localStorage`, and dropped by `forgetSession` because a site handset changes hands. Screens
that can also show every site pass `{ allowAll: true }`, and choosing "every site" there is
local — widening a register for a minute is not a statement about where somebody is working.
The id is a convenience and never an authorisation: every request carrying it is scoped by
`SiteAccessGuard` on the way through.

`shared/appUpdate.tsx` — **one owner of the service worker registration, and the app looks for
a new version itself.** `registerType: 'prompt'` parks a new version rather than swapping it in
under somebody mid-entry, which is right and is only half the story: a browser checks for a new
worker on a navigation, and an installed PWA on a site phone does not navigate. It is opened in
the morning and reopened onto the same document the next morning, so a version published on
Tuesday could sit unnoticed for a fortnight. So `AppUpdateProvider` asks by itself on the same
three triggers `SyncProvider` and `AuthProvider` use, and the profile screen carries the same
offer on a screen that does not go anywhere — the snackbar is dismissed once, and "Later" is not
"no". A second `useRegisterSW` anywhere is two Workbox instances racing to register one script,
and the offer would then be answered by whichever of them heard about it.

`offline/` — Dexie queue, `saveOrQueue.ts` is the entry point for any mutation that must
survive no signal. A record that has gone out is marked as gone out and is not resent. A
server refusal, duplicate or locked month is surfaced to the supervisor as a question with two
answers (keep mine with a reason, or drop mine), not retried silently. A send that got **no
answer** never counts against the give-up budget: that budget is for a server saying something
unhelpful, and silence is not the server saying anything.

### The app opens without a network, and that shapes the session

Start-up does not depend on reaching the server. `shared/session.ts` keeps the last profile
the server confirmed in `localStorage`, and `restoreSession` returns `VERIFIED`, `CACHED` or
`SIGNED_OUT` rather than a nullable user — because the caller has to do three different
things. The distinction the whole feature turns on is *how* a refresh failed: an answer that
refuses signs the device out, and no answer at all means a valley and must leave the stored
refresh token exactly where it is. Clearing it on a network failure was the original bug, and
it stranded the queue as well as the session.

`OFFLINE_SESSION_GRACE_MS` (14 days) caps how long a cached profile opens the app. The cached
profile grants nothing — every permission on it was already advisory, and the server
re-checks each one — so treat it as UX, exactly like `shared/roles.ts`.

Two things follow that are easy to get wrong:

- **`navigator.onLine` is not evidence.** A document loaded while the connection was already
  gone reports itself online for its whole life, and no `online` event ever fires. Anything
  that must recover from that needs the foreground (`visibilitychange`) and timer triggers
  too — `SyncProvider` and `AuthProvider` both carry all three.
- **Every refresh shares one promise**, inside `refreshSession`. The queue drain and the
  session re-check fire on the same reconnect, and rotating one refresh token twice reads as
  theft to the server, which revokes the whole family.

Read caching is an allow-list in `vite.config.ts`: reference data and the attendance roster,
nothing else. Stock, dashboards, expenses and DPRs are never cached — a stale figure is worse
than a missing one. The caches are cleared in `forgetSession`, since the worker keys responses
by URL and a site handset changes hands. React Query queries run in `offlineFirst` so an
offline read actually reaches that cache instead of being paused before it fires.

**A read cache belongs to the session, not to the tab, and there are two of them.** The one on
disk is the worker's, cleared at both ends of a session. The other is React Query's, held in
memory by a client created once for the life of the tab and keyed by what was asked rather than
by who asked — so signing out and signing in as somebody else handed the second person the
first one's sites, projects and figures, each fresh for a minute apiece and none of them
refetched. `AuthProvider` empties it on `signIn` and on `signOut`; on sign-out **after** the
state is dropped, because clearing under a mounted table is a refetch nobody is waiting for
sent with a token that has just been thrown away. Whether the handset has changed hands is
decided in `login()` against `nirman.lastUser`, which is deliberately the one thing
`forgetSession` does not clear: signing out erases the cached profile, so the sign-in that
followed had nothing to compare against and cleared nothing.

## Database changes

Additive migrations only — an applied migration is **never** edited. Add `V16__…sql` in
`backend/src/main/resources/db/migration/` and restart the backend.

Before a migration has been applied anywhere, `./scripts/dev.sh reset-db` replays from the
baseline (it runs `mvnw clean` first, because stale migration copies in `target/classes`
otherwise collide with renamed ones).

`db/seed/V900`–`V903` is dev sample data, loaded only by the `dev` and `test` profiles'
Flyway locations. The `prod` profile never sees the folder. Tests run migrations **and** the
seed, so a broken seed fails the build rather than a deployment — and tests authenticate as
the seeded users (`viplove`, `uttam`, `vivek`; password `Nirman@123`, local only).

That split is why `V14` exists. Units, materials and the expense taxonomy lived only in the
seed, no screen creates them, and the `prod` profile skips the seed — so a deployed
organisation had empty material and expense-head pickers on every screen with no way to fill
them. `V14__starter_master_data.sql` gives **every organisation that lacks them** the CPWD
starting catalogue, guarded by code so it never overwrites an organisation's own rows and
inserts nothing in dev and test (where the organisation itself only arrives in `V900`,
afterwards). Org-specific data — users, projects, BOQs — still never goes in a migration.

`V15` is the other half of the same problem: a catalogue is never complete, and a lorry at the
gate does not wait for the office. `POST /materials/field` lets somebody holding
`masterdata:provisional` name a material with nothing but a name and a unit; the row is marked
`materials.provisional` until an administrator edits it, and a name the org already holds comes
back as the material it already holds rather than as a second row — two rows for one cement
would split its stock into two balances, neither of them the amount in the shed.

`V24` and `V25` are the same argument in two places: the field has to be able to say a thing
exists without being able to price it. `V24` adds `expense_categories.provisional` and
`masterdata:provisional:head` (V15's twin, one screen along); `V25` adds `site_equipment` and
its four permissions.

`V34` gives the daily report the day it did not happen: `site_operational`,
`non_operational_cause` and `non_operational_note`, with `ck_dpr_operational_cause` keeping the
flag and the cause agreeing for the write that never goes through the service. It adds **no
permission** — the two-author split it comes with is drawn between `dpr:draft` and `dpr:verify`,
which V2 already seeded.

`V36` adds whose cost it is — `expenses.cost_allocation` and `site_share`, the revision columns
behind re-opening, and `expense_categories.default_allocation` with the office heads and a new
`OFFICE-STAFF` set to COMPANY. **One new permission**, `expense:allocate`, for re-deciding
afterwards and not for deciding: the approver's answer rides on his approval. The catalogue half
is guarded by code exactly as V14 is, and repeated in `db/seed/V905` because the dev organisation
only arrives in V900 — after every migration — and a demo whose office bill defaults to the site
is a demo of the bug.

`V35` is the third turn of the same screw, on the one register where the field could not be
given the write at all. `stock_correction_requests` lets somebody holding the new
`inventory:correct` say a stock figure is wrong; it stores no stock, and accepting one posts an
ordinary ADJUSTMENT through `StockAdjustmentService`. **One new permission, not two** —
approving a correction *is* posting the adjustment, so it is held by `inventory:adjust`, which
is already exactly that question. A second one would let an organisation grant the decision to
somebody who cannot make the posting it commits them to.

`V39` gives `dpr_machinery` a rate and the unit it is per — `HOUR` or `DAY`, and no `MONTH`,
because this is one day's report and a monthly rate needs a divisor that two screens would
assume differently. Checks keep the number and its unit together (one without the other is a
figure nobody can multiply) and keep a rate signed by somebody at a time. It stores **no
total**: the amount is derived on read, since the hours can still be corrected before the
signature. **No new permission** — see the plant-pricing rule above.

`V37` gives the report the step above the engineer. It widens `ck_dpr_workflow` to admit
`APPROVED`, adds `approved_at`/`approved_by` with a check that an approval is by somebody at a
time, and mints **one permission**, `dpr:approve`, for the office alone — not folded into
`dpr:verify`, because verifying is the engineer saying what was built and approving is the
office accepting it, and an organisation that got the second by granting the first would have a
two-signature document carrying one signature. It moves no measurement-book row: the quantities
were claimed at the signature and V37 does not touch them.

`V46` is the billing module: `projects.mode`, `agreements` (the tender's details and its rate
chain), `dsr_schedules`/`dsr_items`, `measurement_sheets`/`measurement_lines`, and
`ra_bills`/`ra_bill_items`. **Five permissions**, split between four different people —
`billing:read`, `billing:measure` (the engineer's, and deliberately not `dpr:verify`),
`billing:prepare`, `billing:sign` (separate from preparing for the same reason `dpr:approve` is
separate from `dpr:verify`), and `dsr:manage` (an administrator's alone: a rate is the multiplier
on every quantity in the document). ADMIN gets all five, ENGINEER read and measure, ACCOUNTANT
read and prepare — so no existing user's screens change until a permission is granted.

`V47` is the document vault: `reference_documents` (the shelf, with the PDF in `attachments`),
`agreement_documents` (which editions govern a tender — a stored fact, never a lookup), and
`dsr_schedules.document_id` tying parsed rates back to the edition they were read out of.
**No new permission**: `dsr:manage` already holds this custody, and `billing:read` covers
reading the shelf. See the two rules above for why superseding moves nothing.

`V48` is the part of a bill that is coming back: `expenses.refundable_amount`,
`refund_expected_on`, and the `refunded_amount`/`written_off_amount` running totals the
`expense_refunds` register writes and nothing else does — exactly as `paid_amount` is written
by `PaymentService` alone. The checks keep a deposit inside its own bill, keep what has been
settled inside the deposit, and keep both out of a bill nobody has approved (the same guard V8
put on `paid_amount`, and `VOIDED` is allowed for the same reason). **No new permission** — see
the deposit rule above.

`V49` is the bill settled out of somebody's pocket. It adds `payments.site_advance_id` and drops
two checks that were each stopping a true fact being written: the ceiling on
`site_advances.adjusted_amount`, so a float may be overdrawn, and the status list, which gains
`OVERSPENT`. **No new permission** — see the float rule above.

`V50` is the supplier named at the gate. It adds `vendors.provisional` and mints **one
permission**, `masterdata:provisional:supplier`, granted to the same three roles V15 and V24
named. It is not folded into `vendor:write` for the reason V15 was not folded into
`masterdata:write`: somebody who may name the firm whose lorry is at the gate has not thereby
been given its bank account. `PUT /vendors/{id}/field` is the correcting half, and the office
editing the row clears the flag — that edit is the act of vetting it.

`V51` is the papers behind a staff record: `staff_documents`, one row per file, keyed to the
member and typed off a closed list with a note beside it. **No new permission** — see the rule
above. It adds no column to `staff_profiles` and no flag anywhere: a document is evidence for
what the record already says, not a second place to say it.

`V52` is the evidence behind a movement of stock: `goods_receipt_attachments` and
`material_issue_attachments`, the shape `expense_attachments` (V40) and `payment_attachments`
(V45) already had — the link only, with the file in `attachments` and a `doc_type` saying what
the picture is of. **No new permission**; the requirement is enforced in `MaterialEvidencePolicy`
and not by a check constraint. See the rule above.

`V53` gives the supplier register's fifth kind a sentence: `vendors.supplies_note`, set only
alongside `vendor_type = OTHER` and required there by `MasterDataService` for anything onboarded
after it. The same split V34 drew for a lost day — the list is the half that can be counted and
the note is the half a person reads — and the check constraint runs one way only, because rows
that carried OTHER before the column existed are old rather than wrong. **No new permission.**

`V54` is the salary as the law reads it, and the month's document. It adds the five components
and the professional tax to `staff_salary_revisions` (nullable, with a check that they come to
`monthly_amount` when present); the enrolment half — employee number, designation, UAN, ESIC
number, the two applicability flags and `pf_on_full_wages` — to `staff_profiles`; and
`payroll_runs` and `payslips`. **Two new permissions**, `payroll:read` and `payroll:process`,
split the way `staff:read` and `staff:write` are and granted to ADMIN and ACCOUNTANT; there is
deliberately no third for issuing the slip, since drawing a month and finalising it are one job
in one sitting and an organisation that could split them would have somebody able to produce
twenty documents nobody can make final. It also **grants `staff:read` and `staff:write` to
ACCOUNTANT**, which V22 gave to the administrator alone: that was right when the record held an
address and a next of kin and stopped being right when the record became the thing salaries are
computed from, because an accountant who has to ask for every bank account keeps his own copy in
a spreadsheet. And it widens `ck_staff_document_type` with `OFFER_LETTER`. No rate, ceiling or
percentage is stored anywhere — see the salary rule above.

`V55` gives the machine its pictures: `site_equipment_photos`, the existing single photographs
carried across into it, and `site_equipment.photo_attachment_id` dropped afterwards — kept as
"the first picture" it would have been a second version of the truth, the one that stops matching
the day somebody deletes that picture, which is why V19 dropped the two site staffing columns
rather than keeping them as a summary of the list that replaced them. **No new permission.**

`V61` hands the worker register to every role: `worker:read`, `worker:write`, `wage:read` and
`wage:write` go to ENGINEER, SUPERVISOR and ACCOUNTANT wherever V2 and V6 had not already put
them. It reverses V6's decision to keep `wage:write` with the office, on the firm's instruction
that the rate is agreed at the gate by whoever takes the man on, and a week of days costing
nothing is the worse record. Nothing about the rate's shape changes: it is still a revision
(`POST /workers/{id}/wage-rates`, now with the overtime rate optional and derived from the
shift of the site he stands on that day, exactly as at onboarding), still audited, and still
frozen onto every day already verified. **No new permission.**

`V62` is the payday: `worker_payments`, one row per man per hand-over, the ledger's `PAYMENT`
entry pointing at it. It touches no column on `worker_advances` — `recovered_amount`, the
generated `balance_amount` and the status were always there, and V62 is what finally writes
them. **No new permission**; see the advance rule above.

`V63` mints `worker:advance` and grants it to every system role — see the advance rule above
for why it is not `advance:issue`. It moves no row and changes no screen of the accountant's.

`V64` lets a worker stand on more than one site: it drops `uq_alloc_open` for
`uq_alloc_open_site`, one open posting per worker *per site*. It moves no row and adds no
column; what it changes is where "one man, one roll, one morning" is enforced — see the rule
above. **No new permission.**

`V65` lets the office send a signed report back: `daily_progress_reports.revision`,
`returned_at` and `returned_by` (the engineer's earlier returns are carried onto the last two
from `verified_by`, and `ck_dpr_decided_by` is restated over them); and on
`boq_progress_entries` the `dpr_revision` a claim was posted under and the `reverses_entry_id`
a withdrawal points at, with `uq_boq_entry_dpr_item` rebuilt per revision and
`uq_boq_entry_reversal` keeping a withdrawal to one per claim. **No new permission** — see the
rule above.

`V66` is work recorded by item: `work_logs` (with a nullable `reported_quantity` — null is
not zero, a day of shuttering produces nothing measurable), `work_log_labour` (a named man's
`day_share`, 0 < share ≤ 1) and `work_log_trade_counts`. It writes no attendance, no stock and
no measurement-book row. **No new permission** — see the rule above.

`V60` is the member's own signature: `users.signature_attachment_id`, nullable, the file in
`attachments` claimed to the user id. **No new permission** — see the rule above for why nobody
but the member may write it. `StorageClient` gains `get`, because drawing a picture into a PDF
the server is rendering is the one case a signed link is the wrong shape for.

**A note on JPQL and optional parameters.** `(:param IS NULL OR column = :param)` expands to two
placeholders, and Postgres cannot infer a type for the one standing alone in `? IS NULL` — it
refuses to prepare the statement with `could not determine data type of parameter`. The billing
repositories pass a typed boolean flag beside an always-bound value instead
(`:ignoreCutoff = TRUE OR s.measuredOn <= :cutoff`), so every parameter appears in a typed
comparison. Older queries elsewhere still use the `IS NULL` form; they work only because nothing
calls them down the null path.

Hibernate is `ddl-auto: validate`. Flyway owns the schema; an entity that drifts from a
migration fails at startup.

## API conventions

Base path `/api/v1`, JSON only, OpenAPI at `/swagger-ui.html`. Full spec in
`docs/05-api-spec.md`. Worth knowing before writing an endpoint:

- Transaction-creating POSTs accept `Idempotency-Key`; repeats return the original response.
- Mutating PUT/PATCH requires `version` in the body.
- Pagination is `?page=0&size=25&sort=createdAt,desc`, returned as `PageResponse`.
- Filtering uses explicit named params per endpoint. No generic query DSL is exposed.
