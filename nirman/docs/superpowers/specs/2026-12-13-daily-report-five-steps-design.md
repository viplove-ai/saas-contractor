# Daily report in five steps — design

> **Changed 2026-12-25 (V67).** Material received opens on "No material received today / Yes,
> material received"; weather, temperature and hours lost are no longer asked for; an expense is one
> Amount with no GST and no "Other…" head; work can be ad hoc as well as a contract item. See the
> V67 note in `CLAUDE.md`. What follows is the design as first agreed.

Branch: `ui-flow-redesign`. Status: **agreed 2026-12-13.** Builds on `docs/11-record-work-by-item.md`
(the item-first work step, V66 `worklog` module), which stays as it is.

## Why

The evening report should be one guided walk a supervisor cannot get lost in: nothing missed, no
hunting across screens, no Save button to forget. Today the report is two steps for the
supervisor (Work done, The day so far) and three for the engineer (+ Observations), with the
operational question, weather, external labour, expenses, machinery and photographs piled onto
one long "day so far" step, material received sent to another screen, and the muster on another
screen again.

## The five steps

Same five steps, same order, for the supervisor and the engineer.

| # | Step | What is on it |
|---|---|---|
| 1 | **Material received** | The day's goods receipts at this site as cards. **Add delivery** opens the existing receive form (challan, supplier, invoice, two photographs) — the full form, not a quick line, for the reason material left the report in the first place. Deliveries entered from the Inventory → Receive tab for this site and date appear here. |
| 2 | **Expenses** | The day's expenses at this site as cards. **Add expense** opens the existing expense form (bill photo, head, allocation). Expenses entered from the Expenses tab for this date appear here. |
| 3 | **Did the site work?** | Yes / No. Weather, temperature, working hours lost. **Yes:** the day's muster is marked on this step (the existing mark-attendance screen's content, embedded). **No:** the reason and note; step 4 is skipped. |
| 4 | **Work done** | The item list from docs/11. Per item: reported quantity, own men with their share of the day or external labour (the existing outsourced-labour dropdown). Below the items, **machinery used** that day. The engineer sees his Measured box beside the reported figure, as today. |
| 5 | **Photographs** | Site photographs (at least one before the report can go). For the engineer also: *Instructions received from the department* and *Plan for tomorrow*. The last button is **Hand over** (supervisor) or **Sign** (engineer). |

On a day the site did not work: 1 → 2 → 3 → 5.

## Saving

- **No Save buttons on any step.** Step 1, 2 and 4 entries are records of their own (goods
  receipt, expense, work log) and save the moment the entry's form is closed with its tick — the
  same offline-queued save they use on their own screens. Step 3's muster saves as the muster does.
- **Next saves the report's own fields** (operational, cause, weather, temperature, hours lost,
  instructions, plan for tomorrow) as the draft, then moves on. If the save fails offline it is
  queued; Next is never blocked on the network.
- The **step bar is tappable**, on phone too, so either author can go back to any step and edit.
  Back also saves.
- The only button left on the last step is the one that changes the report's state: Hand over /
  Sign. "Save draft" goes.

## One source of truth

The report reads material received, expenses, attendance and work logs from their own records,
by site and date — as it already does. Nothing is copied into the report, so an entry made on an
independent tab and an entry made inside the report are the same row and show in both places.

## Rules this must not break

- The muster is still the only attendance; the work log only divides a man's day.
- Stock moves only through the ledger; receipts are ordinary goods receipts.
- Only the engineer's signature claims work; the supervisor's quantity is a report.
- Once handed over, the report's frozen figures do not move; the record screens stay open
  (current behaviour, kept).
- Permissions unchanged: what a user cannot do on the independent tab they cannot do inside the
  report (a step they have no permission for shows read-only).

## Machinery move

Machinery moves from the day step to step 4, **below the item list, as the day's list** — the
same `dpr_machinery` rows, hours run / idle, the office's plant rates untouched. It is not tied
to an item: CLAUDE.md draws the two-author line where claiming does, and a mixer's hours claim
nothing against a contract line. It stays the supervisor's half: the engineer sees it read-only.

## Who writes what (unchanged)

The two-author split in CLAUDE.md holds. The engineer walks the same five steps, but step 3
(operational, weather, cause) and the machinery list are read-only for him
(`assertSupervisorHalfUntouched`). Steps 1 and 2 are governed by the record's own permission
(`inventory:receive`, `expense:create`), exactly as on the independent tabs.

## Approaches considered

1. **Re-arrange the existing wizard** (chosen): keep `DprWizardPage` as the shell, replace its
   three step constants with five, and embed the existing receive, expense and muster content as
   step bodies. Least new code; the independent tabs and the report share the same components.
2. *New report screen from scratch* — clean, but duplicates every form and its tests.
3. *Each step a link out to the existing tab and back* — no embedding work, but it is the
   screen-hopping the redesign exists to remove.

## Left to the builder

- How the receive and expense forms are hosted inside a step (dialog / full-screen sheet on
  phone) — whichever reuses the existing page component with the least change.
- CLAUDE.md: update the material, two-author and photograph rules that name the old steps.
- Test updates for `DprWizardPage.test.tsx` and the moved cards.
