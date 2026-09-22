# 05 — API specification

Base path `/api/v1`. JSON only. OpenAPI served at `/swagger-ui.html`.

## Conventions
- **Auth**: `Authorization: Bearer <access token>` on everything except `/auth/login` and `/auth/refresh`.
- **Correlation**: request may send `X-Correlation-Id`; the response always returns one, and it appears in every log line.
- **Idempotency**: transaction-creating POSTs accept `Idempotency-Key: <uuid>`. Repeats return the original response.
- **Optimistic locking**: mutating PUT/PATCH requires `version` in the body. Mismatch → `409`.
- **Pagination**: `?page=0&size=25&sort=createdAt,desc`. Response is `{content, page, size, totalElements, totalPages}`.
- **Filtering**: explicit named params per endpoint (`siteId`, `projectId`, `from`, `to`, `status`, `q`). No generic query DSL exposed.
- **Errors**: RFC 7807.
```json
{ "type":"https://nirman/errors/validation", "title":"Validation failed", "status":400,
  "detail":"2 fields rejected", "instance":"/api/v1/attendance",
  "correlationId":"9f1c…", "errors":[{"field":"checkOutTime","message":"must be after checkOutTime"}] }
```
- **Status codes**: 200 read, 201 create (with `Location`), 204 delete/void, 400 validation, 401 unauthenticated, 403 permission or site scope, 404, 409 conflict/version/duplicate, 422 business rule (negative stock, locked period), 429 rate limit, 500.

## Endpoints

### /auth
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` | body `{username,password}` → access + refresh + user profile |
| POST | `/auth/refresh` | rotates refresh token; reuse revokes family |
| POST | `/auth/logout` | revokes current refresh family |
| POST | `/auth/password/change` | requires current password |
| GET | `/auth/me` | profile, roles, permissions, assigned sites, `signatureAttachmentId`, `outstanding` |
| PUT | `/auth/me/signature` | `{attachmentId}` of an uploaded picture — the caller's own signature; returns the profile |
| DELETE | `/auth/me/signature` | takes the caller's signature off and discards the file; returns the profile |

### /users, /roles
`GET|POST /users` (`?q`, `?active`, `?role`), `GET|PUT /users/{id}`, `PATCH /users/{id}/status`, `POST /users/{id}/password/reset`, `GET|PUT /users/{id}/sites`, `GET|PUT /users/{id}/roles`, `GET /roles`, `GET /permissions`.

A reset takes `{temporaryPassword}`, returns 204 and never echoes a password: it forces `must_change_password` and revokes the member's refresh families, so the value the admin typed is the only copy. Creating a site with `siteEngineerId` or `supervisorId` opens a site assignment for those members, and dropping them closes it — `sites.supervisor_id` is a label, `user_site_assignments` is the permission, and the two are kept in step server-side.

### /staff
`GET /staff`, `GET /staff/dashboard`, `GET|PUT /staff/{userId}`, `GET|POST
/staff/{userId}/salary`, `GET|POST /staff/{userId}/documents`, `DELETE
/staff/{userId}/documents/{documentId}`, `POST /staff/{userId}/offer-letter/preview`,
`POST /staff/{userId}/offer-letter`.

`/users` administers logins; this administers people — where they live, who to telephone, what
was agreed about their pay. A member with no record reads as the login plus blanks rather than
as a 404: the screen's job is to collect what is missing and it cannot do that from an error.
`PUT` takes the record whole, with `version` null on the first save and required afterwards.

`POST /staff/{userId}/salary` takes the **five components** — `basic` (required),
`dearnessAllowance`, `hra`, `conveyance`, `otherAllowance` — plus `effectiveFrom` and a
required `reason`. There is no gross field: it is derived, because a
total typed beside a breakdown is a total that can disagree with it. Appended and never edited;
two revisions effective the same day are a 409. The response carries `statutoryWages` — basic
and dearness allowance, raised to half the packet where the allowances exceed that — which is
what tells an office whether the split it wrote is doing what it thinks.

The annexure prints the deductions it can compute — provident fund and state insurance, through
the same `StatutoryContributions` the payroll uses — with **"Not applicable"** where a scheme does
not reach the member, and states in a box that tax is extra and no take-home is given.
Accommodation and fuel (V56) print as a clause of their own; they are facilities and never
components of the salary, so neither reaches the structure or a payslip.

`POST /staff/{userId}/offer-letter/preview` returns the rendered PDF and keeps nothing.
`POST /staff/{userId}/offer-letter` renders it **again on the server** and files it on the
record as a `staff_documents` row of type `OFFER_LETTER`, returning that row. Both take only
what belongs to the letter — `joiningOn`, `letterDate`, `reference`, `placeOfPosting`,
`respondBy` — because every term it states is already on the record. **The signatory is the
administrator issuing it** (V60): the name comes off the session and the signature off his own
account, so an accountant holding `staff:write` is refused (403), and issuing is refused (422)
while the administrator has no signature on file — a preview prints the line blank. Refused
with a sentence where there is no record, no joining date, no salary, or a salary with no
breakdown. `staff:write`; no permission of its own.

`/auth/me/signature` is the member's own and takes no user id: a picture (never a PDF) uploaded
under `ownerEntityType=USER_SIGNATURE`, claimed to the user id, replaced by discarding the old
file. `MeResponse.outstanding` lists what the member still has to supply — today `SIGNATURE`
for everybody, because every role signs something — and the shell prompts for it at sign-in
until the list is empty. The daily report's PDF draws the preparer's and the verifier's
signatures over their names once each act has happened, from what each holds on the day it is
printed.

### /payroll
| Method | Path | Notes |
|---|---|---|
| GET | `/payroll/runs` | every month drawn, newest first (`payroll:read`) |
| POST | `/payroll/runs` | `{periodMonth, payableDays?, notes?}` — opens the month and draws every slip it can. `payableDays` defaults to the calendar's count. Refused for a month not yet begun, and 409 for a month already open |
| GET | `/payroll/runs/{id}` | the run, its totals, its payslips, and **`notDrawn`** — everybody on the books with no slip, by name and with the reason. A payroll of eleven in an office of fourteen looks complete otherwise |
| PUT | `/payroll/runs/{id}` | `{payableDays, notes, version}`. Changing the days redraws every slip under it |
| POST | `/payroll/runs/{id}/redraw` | rebuilds the structure half against today's records and adds anybody now drawable. The typed figures are carried across |
| POST | `/payroll/runs/{id}/finalise` | ends the month, once, with no way back. Refused on a run with no payslips |
| DELETE | `/payroll/runs/{id}` | a draft only; a finalised run is a 409 |
| PUT | `/payroll/payslips/{id}` | the figures no rule can know: `paidDays`, `overtimeHours`, an optional `overtimeAmount` override, `tds`, `salaryAdvance`, `otherDeduction` + note, `remarks`, `version`. Everything else is recomputed from them in the same call |
| DELETE | `/payroll/payslips/{id}` | takes somebody out of the month. Really removed rather than zeroed: a slip of zeroes says he was paid nothing, which is a different claim |
| GET | `/payroll/members/{userId}/payslips` | one member's slips, newest month first |
| GET | `/payroll/runs/{id}/register.pdf` | the office's landscape sheet — carries the employer's own contributions |
| GET | `/payroll/runs/{id}/payslips.pdf` | every slip, one to a page |
| GET | `/payroll/payslips/{id}/pdf` | one member's slip, as it is handed to him |

`payroll:process` for everything that changes a month, `payroll:read` for the rest and for all
three documents. A draft prints, and says so across the page. Overtime sent as hours alone is
priced at twice the ordinary rate on a twenty-six day month of eight hours; `overtimeAmount` is
for an office that has agreed something else, and the hours still print beside it.

### /projects, /sites, /boq-items
`GET|POST /projects`, `GET|PUT /projects/{id}`, `GET /projects/{id}/summary`.
`GET|POST /sites` (`?projectId`), `GET|PUT /sites/{id}`, `GET|POST /sites/{id}/stores`.
`GET /stores` (`?siteId`), `PUT|DELETE /stores/{id}`.
`GET|POST /boq-items` (`?projectId&siteId`), `GET|PUT /boq-items/{id}`, `POST /boq-items/{id}/progress`.

Creating a site also creates its default store, coded and named `site-<site code>` and
`site-<site name>`. Nobody is asked for it: a store is the shed by the gate, and a site
without one meets its first delivery with an empty store picker. `/stores` is the register
for the sites that keep more than one — `GET` there returns each store with its site's code
and name, narrowed to the caller's assignments like every other site-scoped read. A store is
reached through its site's fence and holds no permission of its own (`site:read`,
`site:write`, `site:delete`). `DELETE` is refused for any store the stock ledger, a receipt,
an issue, a transfer or a stock count has ever named; a store that is finished with is set
`active: false`, which keeps its ledger readable and stops new documents naming it.

### /workers
`GET|POST /workers` (`?siteId&contractorId&skill&active&q`), `GET|PUT /workers/{id}`,
`GET|POST /workers/{id}/wage-rates` (POST closes the open rate and opens a new one),
`GET|POST /workers/{id}/allocations` (POST is a transfer: every open posting closes the day
before and one opens at the new site), `POST /workers/{id}/allocations/share` (V64: lends
him to a second site from a date; his other postings stay open and he is on both rosters),
`POST /workers/{id}/allocations/{allocationId}/end` (`{lastDay}`; ends one of a shared man's
postings, refused on his last one), `POST /workers/{id}/photo`. All three posting writes are
`worker:write`; a transfer asks only that the caller hold a site the man stands on, a share
asks that he hold the site he is lending him to as well unless he sees every site.

### /worker-advances, /worker-payments
| Method | Path | Notes |
|---|---|---|
| GET | `/worker-advances` | `?siteId&workerId&from&to` paged, newest first — `worker:read` |
| POST | `/worker-advances` | `worker:advance` (V63; every role, site-scoped). Client id, server number. `recoverable` is asked, never assumed. Nothing reaches the ledger until approved |
| POST | `/worker-advances/{id}/decision` | `{action:APPROVE\|REJECT,remarks}` — `advance:settle:approve`. Approving a recoverable advance posts `ADVANCE` to the wage ledger |
| GET | `/workers/{id}/settlement` | `?from&to` — `wage:read`. `earned − advance − paid − deduction = netPayable`, with the ledger lines; `openAdvanceAmount` is the part of `advanceAmount` no payday has yet closed |
| GET | `/worker-payments` | `?siteId&workerId&from&to` paged — `wage:read` |
| POST | `/worker-payments` | `payment:record`. The payday: posts `PAYMENT` to the ledger and marks the man's open recoverable advances recovered, oldest first, out of what his wages have covered. Refused (`payment.exceeds-payable`) past `netPayable` — money beyond that is an advance. Idempotent on the client id. Books no expense: the wage was costed at verification |

### /attendance
| Method | Path | Notes |
|---|---|---|
| GET | `/attendance/roster?siteId&date` | workers posted to the site that day with any existing record prefilled; below them, men posted there *later* (each with `postedFrom`) when the day is on or after the site's start and its report is not `APPROVED` — `reportApproved` and `markableFrom` say why the list is what it is |
| POST | `/attendance/bulk` | idempotent; array of records, one client UUID each |
| PUT | `/attendance/{id}` | draft only |
| POST | `/attendance/submit` | `{siteId,date}` → Draft → Submitted |
| POST | `/attendance/verify` | `{ids[],action:VERIFY\|REJECT,remarks}` |
| POST | `/attendance/{id}/corrections` | reason, old value, new value; raises an approval |
| POST | `/attendance/lock` | `{siteId,yearMonth}` admin only |
| GET | `/attendance` | `?siteId&from&to&workerId&status` paged |
| GET | `/attendance/summary` | `?siteId&from&to&groupBy=worker\|contractor\|skill\|date` |

### /materials, /inventory
`GET|POST /materials`, `GET|PUT /materials/{id}`, `GET|POST /materials/{id}/conversions`, `GET /units`.
`POST /materials/field` names a material at the gate from a name and a unit
(`masterdata:provisional`); the row is marked provisional and a name the organisation already
holds comes back rather than being duplicated.
`PUT /materials/{id}/field` is its second half — the same permission correcting the name it
gave, and only the name: not the rate, not the unit, because changing what a material is
measured in re-reads every quantity ever booked against it. Needs `version`. A field
correction marks the row provisional again so the office reads the new name; an office
caller's does not. A rename onto a name the catalogue already holds is a 409.

### /vendors, /expense-categories
`GET|POST /vendors` (`?type&active&q`), `GET|PUT /vendors/{id}` — `vendor:write`, not
`masterdata:write`, because onboarding a dealer is the accountant's work.

**Nobody types a supplier code.** `code` on the POST is optional and every screen leaves it
out; the server derives one from what he supplies and what he is called — `MAT-SHIVSHAKTI`,
`TRN-KUMAONCARRIERS` — appending `-2` for a second firm of the same name and falling back to
the `VEN-<year>-<n>` counter for a name with nothing usable in it. A code that *is* sent is
kept, for an organisation migrating a register whose codes already mean something.

`GET|POST /expense-categories` is the office's taxonomy. `POST /expense-categories/field`
takes a name alone (`masterdata:provisional:head`) and is what the "Other" answer on the
add-expense screen posts: the head is marked provisional with neither cost flag set, and a
name already on file comes back rather than becoming a second line of the same report.

| Method | Path | Notes |
|---|---|---|
| POST | `/inventory/opening-stock` | one-time per store+material; 409 on a second |
| GET|POST | `/inventory/goods-receipts` | idempotent on the client id; multi-line; 409 on a repeated vendor invoice unless `?force=true` |
| GET | `/inventory/goods-receipts/{id}` | |
| POST | `/inventory/goods-receipts/{id}/verify` | `{action:VERIFY\|REJECT}` — verifying is what puts material into the store |
| POST | `/inventory/goods-receipts/{id}/cancel` | only before it has posted |
| GET|POST | `/inventory/issues` | idempotent; requires boqItemId or purpose |
| GET | `/inventory/issues/{id}` | |
| POST | `/inventory/issues/{id}/approve` | `{action:APPROVE\|REJECT}` — approving takes the stock out and freezes the average onto the lines |
| POST | `/inventory/issues/{id}/cancel` | only before it has posted |
| GET|POST | `/inventory/transfers` | |
| GET | `/inventory/transfers/{id}` | readable by whoever runs either end |
| POST | `/inventory/transfers/{id}/dispatch` | → IN_TRANSIT; out of the sender, counted at neither store |
| POST | `/inventory/transfers/{id}/receive` | → RECEIVED; credits what actually arrived, records the shortage |
| POST | `/inventory/transfers/{id}/cancel` | only before dispatch |
| POST | `/inventory/wastage` | type WASTAGE or DAMAGE, reason mandatory |
| GET|POST | `/inventory/counts` | physical count; system quantity frozen per line, variance computed server-side |
| GET | `/inventory/counts/{id}` | |
| POST | `/inventory/counts/{id}/decision` | `inventory:adjust` only; approving posts one adjustment per differing line |
| POST | `/inventory/adjustments` | admin only, signed, reason mandatory |
| GET | `/inventory/stock` | `?storeId&siteId&materialId&lowOnly` current qty, avg rate, value, in transit |
| GET | `/inventory/ledger` | `?storeId&materialId&from&to` append-only movement, oldest first |
| GET|POST | `/inventory/equipment` | plant held at a store — **not stock**, nothing here touches the ledger. `?siteId&storeId&status`. POST is idempotent on the client id and needs `equipment:create`; the row is PENDING unless the caller may accept it |
| GET | `/inventory/equipment/{id}` | |
| POST | `/inventory/equipment/{id}/decision` | `{action:ACCEPT\|REJECT,remarks}` — `equipment:approve`, admin only |
| PUT | `/inventory/equipment/{id}` | correct an entry. `equipment:write` on any row; `equipment:create` on any row at a site the caller is posted to, and that correction re-opens it to PENDING and drops the old decision. Needs `version` |
| POST | `/inventory/equipment/{id}/photos` | `{attachmentIds:[...]}` — a batch, because the plate and the damage are photographed in the same minute and one request per picture re-opens the row per picture. Same rule as PUT above; adding to a row that already carries pictures re-opens it from the field, adding the first ones does not |
| DELETE | `/inventory/equipment/{id}/photos/{photoId}` | takes one picture off and discards the file with it. Named by the photograph's own row, so nothing can unpick a file from a machine it never belonged to. Removing from the field always re-opens a decided row |
| DELETE | `/inventory/equipment/{id}` | `equipment:write`, admin only. Soft |
| GET|POST | `/inventory/stock-corrections` | the field asking for a stock figure to be put right. `?siteId&storeId&status`. POST needs `inventory:correct`, is idempotent on the client id, and **posts nothing**; signed `quantityDelta`, reason mandatory. One open request per store and material — a second is a 409 |
| POST | `/inventory/stock-corrections/{id}/decision` | `{action:ACCEPT\|REJECT,remarks}` — `inventory:adjust`, because accepting *is* posting the adjustment. ACCEPT runs the ordinary ADJUSTMENT through the ledger, so a closed period or a balance that would go negative refuses it and leaves the request PENDING |

### /material-estimates
`GET|POST /material-estimates` (`?projectId&materialId&level`) — a repeat for the same scope
and level supersedes rather than overwrites.
`POST /material-estimates/derive` turns a BOQ line's work quantity into a material quantity
through a consumption norm.
`GET /material-estimates/variance?projectId&level&materialId` — estimated versus actual,
measured **only over the BOQ scope the estimate covers**, with uncovered consumption itemised
beside it and a `scopeComplete` flag saying whether the figure is the whole story (docs/09 B).

### /expenses, /payments, /advances
| Method | Path | Notes |
|---|---|---|
| GET|POST | `/expenses` | idempotent on the client id. POST returns **409 with the candidates** on a duplicate — exact vendor-and-bill-number, or same vendor and amount within a week — unless `?force=true`, which then requires `duplicateOverrideReason`. GET filters `?siteId&vendorId&categoryId&status&allocation&paymentStatus&from&to` |
| GET | `/expenses/summary` | what the same filter adds up to: booked, the site's share, the company's, paid, payable — computed per call, never stored |
| GET|PUT | `/expenses/{id}` | PUT for draft, returned and rejected rows only. An approved expense is re-opened or voided, never edited in place |
| POST | `/expenses/{id}/submit` | bill number, attached photograph or `noBillReason` required above `expense_settings.bill_required_above`; raises the approval chain |
| POST | `/expenses/{id}/approve` | `{action:APPROVE\|REJECT\|RETURN,remarks,allocation,siteShare,allocationNote}` — routes to the same engine as `/approvals/{id}/action`. The allocation is taken **only on an approval**; absent, the head's proposal stands |
| PUT | `/expenses/{id}/allocation` | `expense:allocate`. Re-decides whose cost it is — `{allocation:SITE\|COMPANY\|SPLIT,siteShare,note}`. Refused on a closed site, a locked period, a void row, and on a material-purchase or wage head whose value is counted at the site |
| POST | `/expenses/{id}/revise` | the author re-opens an approved expense: keeps its number, cancels its approval, re-enters the chain. Needs `reason` and `version`; refused once anything has been paid against it |
| POST | `/expenses/{id}/void` | never a hard delete; cancels any level still waiting |
| POST | `/expenses/{id}/attachments` | links an uploaded bill photograph |
| GET|POST | `/payments` | partial payments are the normal case; refuses more than is still payable, and anything against an unapproved expense. POST takes an optional `attachmentId` and `proofType` (RECEIPT/SCREENSHOT/BANK_SLIP/OTHER) — the receipt or UPI screenshot, claimed by the payment in the same transaction; the response carries `attachments`. `?vendorId&expenseId&from&to` |
| GET | `/vendors/balances` | approved cost, cash paid and payable per vendor — derived from the bills, never stored |
| GET|POST | `/advances` | site float issued to a member of staff (`advance:issue`) |
| GET | `/advances/{id}` | |
| GET|POST | `/advances/{id}/settlements` | attach approved expenses and record cash returned. **Nothing moves on the float until the settlement is approved** |
| POST | `/settlements/{id}/decision` | `{action,remarks}` — approving is what clears the float |
| GET | `/advances/balances` | `?userId&siteId` — floats still outstanding |

### /dprs
`GET|POST /dprs` (`?siteId&status&from&to`), `GET|PUT /dprs/{id}`,
`GET /dprs/prefill?siteId&date` → labour, material, expense rollup for the day,
`POST /dprs/{id}/submit`, `POST /dprs/{id}/verify`, `POST /dprs/{id}/approval`,
`POST /dprs/{id}/send-back`, `POST /dprs/{id}/photos`, `GET /dprs/{id}/pdf`,
`GET /dprs/photos?projectId&siteId&from&to&page&size` → a project's gallery: every photograph
on every live report of the project, newest day first and in report order within a day, each
naming its report (`dprId`, `dprNumber`, `reportDate`, `workflowStatus`) and its site. Behind
`dpr:draft`, `dpr:verify` or `dpr:approve` — reading a report's pictures is reading the
report — and narrowed to the caller's sites as the register is. Nothing is stored for it.

`PUT /dprs/{id}` writes whichever half the caller owns. Work items and the narrative need
`dpr:verify`; the day's account — the operational status, the conditions and the plant — is
writable by any `dpr:draft` holder posted to the site while the report is `DRAFT`, `REJECTED`
**or** `SUBMITTED`, and never by a `dpr:verify` holder after the handover, who is about to sign
under it. The two halves are applied separately, so a save carrying only one of them cannot
delete the other.

`POST /dprs/{id}/approval` is the office's final acceptance — `dpr:approve`, on a `VERIFIED`
report, once. It claims nothing: the measured quantities reached the measurement book at
`verify` and are untouched by it.

`POST /dprs/{id}/send-back` `{reason}` is the office's other answer — `dpr:approve`, on a
`VERIFIED` or an `APPROVED` report. The report goes back to `REJECTED` for both authors to
correct and resubmit, `revision` is incremented, `returnedBy`/`returnedAt` name the return and
`rejectionReason` carries why; `verifiedAt`, `verifiedBy`, `approvedAt` and `approvedBy` are
cleared. Unlike the approval it **does** move the measurement book: every claim the signature
posted is withdrawn by a negative entry against the same line, day and report (visible in the
line's ledger with `reversesEntryId` set), and the next `verify` claims afresh under the new
revision. A `SUBMITTED` report is refused here — it is still the engineer's to return through
`verify` — and so is a draft, which has no signature to withdraw.

The prefill is **derived on every call**, never cached: the exit criterion is that it matches
the underlying records exactly, and a late correction, a rejection or a worker added to the
muster at five o'clock all have to show up in it. It carries `labourCostProvisional` because
the wage is frozen at verification — a cost standing on unverified attendance can move
overnight without anybody editing anything, and a report that did not say so would be quoting
a figure it cannot stand behind. `suggestedWorkItems` are BOQ lines that had labour or material
charged to them that day: evidence somebody worked on the line, and **not** a measurement of
how much got built.

The document freezes at `submit`, not at save. From then on `snapshotFrozen` is true and the
rolled-up figures are the report's own — a correction to a record underneath shows up as a
difference rather than by rewriting something an engineer signed. `verify` is the act that
posts measured quantities to the measurement book; a work line with no quantity is recorded
and claims nothing. Verifying twice cannot claim twice (`uq_boq_entry_dpr_item`, V9).

### /approvals
The one queue, whatever module raised the record. `GET /approvals/pending`
(`?entityType&siteId`) matches on the caller's **roles** rather than their user id — the
queue belongs to the job, so an engineer on leave does not take his site's approvals with
him. `POST /approvals/{id}/action` `{action,remarks}`; only the role a level is assigned to
may act. `GET /approvals/history?entityType&entityId` returns every level raised, decided or
not. `GET /approvals/rules` exposes the configured levels and thresholds so a screen can say
who is next.

Routing lives in `approval_rules` alone (docs/09 open question 2). An organisation with no
rules configured gets a single administrator level — never an automatic pass.

### /attachments
`POST /attachments` multipart → metadata + object key; `GET /attachments/{id}/url` → short-lived signed URL after a site-access re-check; `DELETE /attachments/{id}` (draft owners only).

### /reports, /dashboard, /imports
`GET /reports/{name}` with `?format=json|xlsx` — `attendance-register`, `wage-summary`, `stock-position`, `material-consumption`, `low-stock`, `transfer-register`, `wastage`, `expense-register`, `payable-ageing`, `advance-balances`, `budget-vs-actual`.

`expense-register` returns four figures rather than one total: `costIncurred + materialPurchases + labourDisbursements = totalBooked`. Total booked is what left the books, not what the project cost — material purchase becomes inventory and is costed again at issue, and money handed to a worker settles a wage already costed through attendance (docs/09).
`GET /dashboard/admin`, `GET /dashboard/site/{siteId}`, `GET /dashboard/data-quality` — all
`?from&to`, defaulting to the month to date and refusing a range wider than a year.

The dashboards own no tables; every figure comes from a business module's own read API, which
is what stops them becoming a fourth opinion about what a project cost. Material is reported as
**three separate figures that add up**, with every term of the identity on the response:

```
openingValue + received − consumed − residual = inventoryValue
```

`purchased` is beside them and is not one of them — it comes from the bills rather than the
ledger, and it is not expected to equal `received`: freight is booked separately and a bill and
its lorry rarely arrive the same day. `residual` is the difference between that arithmetic and
what the balance cache holds, printed even when it is zero, because a reconciliation you only
see when it fails is one nobody believes when it passes.

`costIncurred` and `totalBooked` are carried apart for the same reason the expense register
carries four figures: the first is what the project cost and may be set against a budget, the
second is what left the books. Every data-quality finding carries `whatToDo` and the examples
behind its count, at one of two severities — a five-level scale invites arguments about whether
something is a three or a four, and nobody acts on a three.
`GET /imports/templates/{entity}` (xlsx), `POST /imports/{entity}` (multipart, dry-run flag), `GET /imports/batches`, `GET /imports/batches/{id}/errors` (xlsx).

### /sync
`POST /sync/batch` — offline queue drain. Array of `{clientId, entityType, payload, clientUpdatedAt}`. Response per item: `ACCEPTED | DUPLICATE | CONFLICT | REJECTED` with reason. This is the only endpoint the offline queue talks to.
