# 11 — Record work by item

Branch: `ui-flow-redesign`. Status: **agreed 2026-12-06. Phase 1 built** (V66, `worklog` module, report's Work done step). Phases 2–3 not started.

**Changed after the first staging build (2026-12-06):** the flow lives **inside the daily report**
as its first step, not as a separate Record work screen and Today button. "Write today's report"
opens on the item list; the conditions, figures and observations follow. The engineer works the
same list — each item carries the site's reported figure and his Measured box beside it, which
replaces his old free-text work step. The screen sections below still describe the content of
the step.

**Changed again (2026-12-13):** the report is now five steps and Work done is the fourth — see
`docs/superpowers/specs/2026-12-13-daily-report-five-steps-design.md`. Items close with
**Done**, which saves them; plant is the day's list on the same step.

## What changes

Today a site's day is entered register by register — the muster, the store, the bill book —
and the daily report's work half is typed by the engineer in the evening. The work and the men
and the cement that went into it are never tied to each other, although the schema has carried
an unused `boq_item_id` on `attendance_records`, `material_issues`, `stock_transactions` and
`expenses` since V1.

The new flow is **item first**. Whoever is on the site picks the contract item that was worked
on, says how much was done, who did it and what material went into it, then picks the next
item. The daily report assembles its work half from those entries.

What it buys is **cost per item**: wages and material booked against the work they produced,
read against the contract rate — "PCC 1:4:8 is costing ₹X a cum against ₹Y". Nothing can say
that today.

## The four decisions

| # | Question | Decided |
|---|---|---|
| 1 | Is picking men on an item the attendance? | **No.** The morning roll stays its own step; item entries only *divide* a man's day across items. Wages, payday and advances keep hanging off the roll, and a watchman or store helper works on no item. |
| 2 | May the supervisor enter a quantity? | **Yes, as a reported quantity.** It reaches the measurement book only when the engineer confirms or corrects it at signing. The engineer's signature is still the only act that claims. |
| 3 | How fine is the labour? | **Named men with a share of their day** on own labour; **head count per trade** on a site flagged `uses_outsourced_labour`. |
| 4 | Where is material issued? | **Both.** Issued inside the flow it is tagged to the item; the store's own issue screen keeps working and can tag an item as it already can. |

Decision 2 relaxes a rule in `CLAUDE.md` — *a caller without `dpr:verify` may not write work
items* — in one precise way: the supervisor writes a **reported** figure on a log, never the
report's work line. The work line is still the engineer's, prefilled from the logs and his to
correct before he signs. `CLAUDE.md` is updated in the same change.

## Screens

All of them work offline (client-generated ids, `saveOrQueue`), like the muster does.

**Today** — the first button becomes **Record work**. Below it, the items already recorded
today with their quantity and head count, and a warning line for anybody on the roll who is on
no item yet (shown, not refused — see decision 1).

**1 · Pick the item** (`/work/new`)
- The project's BOQ items for this site (`boq_items.site_id` = site, or null = whole project).
- **Recently worked here** first (last 14 days of logs at this site), then the rest grouped as
  the NIT grouped them.
- Search on item number and any word of the description.
- Each row: item number, short description, unit, and progress — *412 / 1,050 cum*.

**2 · What was done**
- Quantity today, in the item's unit (blank allowed: a day spent on an item can produce
  nothing measurable — shuttering, curing).
- Where: block / floor / chainage (optional, free text — `work_location` already exists).
- Photograph of the work face (optional here; the report still refuses handover with none).

**3 · Who did it**
- *Own labour:* today's roll at this site, present and half-day men only. Tap to add. Each
  added man gets **what is left of his day** by default (a full day if he is on nothing else);
  a stepper splits it — ½, ¼. A man's shares across items may not add to more than his mark
  (PRESENT 1, HALF_DAY ½) — the same arithmetic `assertDayNotOverclaimed` already runs across
  sites.
- *Outsourced site:* trade + head count rows, from the day's counts.
- Not marked on the roll yet? A link to the muster, back to this step afterwards.

**4 · Material used**
- Store, material, quantity, and the one photograph `MaterialEvidencePolicy` already demands of
  an issue. Saved as an ordinary `material_issues` row with `boq_item_id` set — same ledger,
  same period lock, same refusal to go negative.
- Issues already booked today against this item from the store screen are listed, so nothing is
  issued twice.

**Save → Next item**, or **Done** back to Today.

**Daily report** — the wizard's work step is prefilled from the day's logs, one line per item
(reported quantities summed). The engineer edits and signs as today. Where his signed figure
differs from what was reported, the register shows both.

**Item cost** (`/dashboard/items`, phase 3) — per item: quantity done, labour cost, material
cost, cost per unit, contract rate, margin.

## Data (one migration, V66)

```
work_logs                       one item worked at one site on one day, by one entry
  id uuid PK (client)           org_id, project_id, site_id, log_date, boq_item_id NOT NULL
  reported_quantity numeric     null allowed (see step 2)
  work_location, remarks, photo_attachment_id
  version, created_*, updated_*

work_log_labour                 own labour: a named man's share of his day on this item
  work_log_id FK, worker_id FK, day_share numeric(4,3) CHECK (> 0 AND <= 1)
  UNIQUE (work_log_id, worker_id)

work_log_trade_counts           outsourced site: men per trade on this item
  work_log_id FK, skill_category_id FK, head_count int > 0
```

No column is added to `material_issues`: an issue made from the flow carries `boq_item_id`, and
the log shows issues by (site, date, item). One more source of the same link would be a second
version of it.

**No new permission.** Writing a log is part of writing the day's account (`dpr:draft`);
issuing from it is `inventory:issue`; reading the roll is `attendance:create`. A supervisor
holds all three.

## Backend

New module `worklog` (api / domain / repository / service), following the module rules:
- `WorkLogService` — create / update / delete a log; `@PreAuthorize("hasAuthority('dpr:draft')")`;
  `SiteAccessGuard.assertCanAccess`; `PeriodLockGuard.assertOpen(site, date, LABOUR)`; refused
  once the day's report is `VERIFIED` or later (its work is signed).
- Share check: for each man, the sum of his shares that day ≤ his live mark — read through
  `LabourLookup`, never the attendance repository.
- `WorkLogLookup` — `day(siteId, date)` returns per-item reported quantity, men and shares, trade
  counts. Consumed by `DprPrefillService` (work step prefill) and later by the cost report.
- Endpoints: `GET /work-logs?siteId&date`, `POST /work-logs`, `PUT /work-logs/{id}`,
  `DELETE /work-logs/{id}`, `GET /boq-items/pick?siteId` (recent-first list with progress).
- Labour cost per item is **derived on read**: the man's frozen `computed_wage_amount` × share.
  Unverified days show as unpriced, exactly as the dashboards do now. Nothing is stored.

## Frontend

`features/worklog/` — `api.ts`, Zod schema shared by form and offline draft, `RecordWorkPage`
(the four steps as one scrolling page with a sticky Save on phone), `ItemPicker`. Today gets
the button and the list. The DPR wizard's work step reads the prefill. Registered in the offline
queue handlers.

## Phases

1. **Log and prefill** — V66, `worklog` module, Record work screens (steps 1–3), Today button,
   DPR work-step prefill. Material via a link to the existing issue screen with the item preset.
2. **Material inside the flow** — step 4 in place, issues listed per item.
3. **Item cost** — the dashboard page.

Each phase is its own commit on the branch, tested on staging before the next.

## Rules this must not break

- The muster is still the only attendance; a log never creates, edits or prices a mark.
- Stock still moves only through the ledger; the flow posts ordinary issues.
- Only the engineer's signature claims work; the log's quantity is a report.
- Figures roll up per call; no stored totals.
